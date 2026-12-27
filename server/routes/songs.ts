import { Router, type Request, type Response } from "express";
import type { IStorage } from "../storage";
import ffmpeg from "fluent-ffmpeg";
import { createWriteStream, existsSync, mkdirSync, readFileSync, copyFileSync, statSync } from "fs";
import { join, resolve, sep } from "path";
import { tmpdir } from "os";
import { createReadStream } from "fs";
import { parseFile } from "music-metadata";
import fetch from "node-fetch";
import { unlink, writeFile } from "fs/promises";
import { randomUUID } from "crypto";
import { isWorkerReady, submitGeneration, generateAndWait, pollJob } from "../services/aceStepService";
import { aceTaskId, isAceTaskId, rawAceJobId, aceJobToSunoTracks, aceJobToSunoStatusData } from "../services/aceSunoBridge";
import { stemSeparationService } from "../services/stemSeparation";
import { getGuestUserId } from "../guestUser";
import { isIP } from "net";
import { sanitizePath, isAllowedUrl } from "../utils/security";
import { analysisLimiter } from "../middleware/rateLimiting";
import { deductCredits, refundFailedRender, requireCredits } from "../middleware/requireCredits";
import { CREDIT_COSTS } from "../services/credits";
import { masterAudioFile, MASTERING_DEFAULTS } from "../services/mastering";
import { resolveLocalAudioPath } from "../services/audioPathResolver";
import { convertToMp3 } from "../services/mp3Conversion";
import { analyzeSong } from "../services/songAnalysis";

export function createSongRoutes(storage: IStorage) {
  const router = Router();
  const allowGuestUploads = process.env.ALLOW_GUEST_UPLOADS !== "false";

  // Song upload endpoint - saves uploaded song metadata to database
  router.post("/upload", async (req: Request, res: Response) => {
    // Debug logging
    console.log('🔍 Song upload attempt:');
    console.log('  - req.userId:', req.userId);
    
    // Check if user is authenticated (use guest user for anonymous uploads if enabled)
    if (!req.userId) {
      if (!allowGuestUploads) {
        return res.status(401).json({ error: "Authentication required" });
      }
      console.warn('⚠️ No auth - using guest user for development');
      req.userId = await getGuestUserId(storage);
      console.log('✅ Using guest user ID:', req.userId);
    }
    
    try {
      let { songURL, name, fileSize, format, duration } = req.body;
      
      console.log('📦 SERVER RECEIVED:', {
        name,
        fileSize: fileSize,
        duration: duration,
        format: format,
        hasFileSize: !!fileSize,
        hasDuration: !!duration
      });
      
      if (!songURL || !name) {
        return res.status(400).json({ error: "Missing required fields: songURL and name" });
      }

      console.log('🎵 Saving song to database:', { name, songURL, format });

      // Ensure duration is stored as an integer number of seconds (or null)
      let normalizedDuration: number | null = null;
      if (typeof duration === 'number' && !Number.isNaN(duration)) {
        normalizedDuration = Math.round(duration);
      } else if (typeof duration === 'string') {
        const parsed = Number(duration);
        if (!Number.isNaN(parsed)) {
          normalizedDuration = Math.round(parsed);
        }
      }

      // Convert non-MP3 formats to MP3 for browser compatibility
      let finalURL = songURL;
      
      const lowerFormat = format?.toLowerCase() || '';
      const lowerURL = songURL.toLowerCase();
      
      if (lowerFormat !== 'mp3' && !lowerURL.endsWith('.mp3')) {
        console.log(`🔄 Converting ${lowerFormat || 'unknown'} to MP3...`);
        try {
          finalURL = await convertToMp3(songURL);
          console.log('✅ Conversion complete:', finalURL);
          format = 'mp3';
        } catch (conversionError) {
          console.warn('⚠️ Conversion failed, using original:', conversionError);
          console.warn('   Error details:', conversionError instanceof Error ? conversionError.message : conversionError);
          // Fall back to original URL if conversion fails
          finalURL = songURL;
        }
      }

      // Create song using storage method
      const newSong = await storage.createSong(req.userId!, {
        name,
        originalUrl: songURL,
        accessibleUrl: finalURL, // Use converted URL if available
        fileSize: fileSize || 0,
        format: format || 'audio',
        duration: normalizedDuration,
      });

      // Increment upload count for usage tracking
      await storage.incrementUserUsage(req.userId!, 'uploads');

      // Persist audio bytes into the database so they survive ephemeral disk wipes
      try {
        const objectsDir = process.env.LOCAL_OBJECTS_DIR || join(process.cwd(), 'objects');
        const objectsDirAbs = resolve(objectsDir);
        // Resolve the on-disk path from the stored URL.
        // Audit 2026-04-30 fix (security #4): the previous join(objectsDir, key)
        // was a path-traversal vector — `key` came from URL-decoded user input
        // and could contain `../` segments to escape the objects dir. Now we
        // resolve to an absolute path and verify it's still under objectsDirAbs
        // before reading. If a request tries to traverse out, diskPath stays
        // empty and the readFile branch is skipped.
        let diskPath = '';
        const urlForDisk = finalURL || songURL;
        const safeJoin = (rel: string): string => {
          const candidate = resolve(objectsDirAbs, rel);
          // Ensure candidate is strictly under objectsDirAbs (with a trailing
          // separator on the prefix so /tmp/objectsDir-evil can't sneak past
          // a startsWith check on /tmp/objectsDir).
          const prefix = objectsDirAbs.endsWith(sep) ? objectsDirAbs : objectsDirAbs + sep;
          return candidate.startsWith(prefix) || candidate === objectsDirAbs
            ? candidate
            : '';
        };
        if (urlForDisk.includes('/api/internal/uploads/')) {
          const key = decodeURIComponent(urlForDisk.split('/api/internal/uploads/')[1]?.split('?')[0] || '');
          if (key) diskPath = safeJoin(key);
        } else if (urlForDisk.startsWith('/objects/')) {
          diskPath = safeJoin(urlForDisk.replace('/objects/', ''));
        }

        if (diskPath && existsSync(diskPath)) {
          const audioBuffer = readFileSync(diskPath);
          const base64Audio = audioBuffer.toString('base64');
          const ext = (format || '').toLowerCase();
          let mime = 'application/octet-stream';
          if (ext === 'mp3') mime = 'audio/mpeg';
          else if (ext === 'wav') mime = 'audio/wav';
          else if (ext === 'm4a' || ext === 'mp4' || ext === 'aac') mime = 'audio/mp4';
          else if (ext === 'ogg') mime = 'audio/ogg';
          else if (ext === 'flac') mime = 'audio/flac';

          await storage.updateSong(newSong.id, {
            audioData: base64Audio,
            mimeType: mime,
          });
          console.log(`💾 Audio bytes persisted to DB for song ${newSong.id} (${(audioBuffer.length / 1024 / 1024).toFixed(1)} MB)`);
        } else {
          console.warn(`⚠️ Could not persist audio to DB — disk file not found: ${diskPath}`);
        }
      } catch (persistErr) {
        // Non-fatal: song metadata is saved, audio just won't survive redeploy
        console.warn('⚠️ Failed to persist audio bytes to DB:', persistErr);
      }

      console.log('✅ Song saved successfully:', newSong.id);

      res.json(newSong);
    } catch (error) {
      console.error('Song upload error:', error);
      res.status(500).json({
        error: "Failed to save song",
        message: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  // Delete song endpoint
  router.delete("/:id", async (req: Request, res: Response) => {
    // Use guest user for anonymous requests if enabled
    if (!req.userId) {
      if (!allowGuestUploads) {
        return res.status(401).json({ error: "Authentication required" });
      }
      req.userId = await getGuestUserId(storage);
    }

    try {
      const songId = req.params.id;
      console.log(`🗑️ Deleting song: ${songId} for user: ${req.userId}`);

      // Check ownership
      const song = await storage.getSong(songId);
      if (!song) {
        return res.status(404).json({ error: "Song not found" });
      }

      if (song.userId !== req.userId) {
        console.warn(`❌ Access denied deleting song ${songId}. Owner: ${song.userId}, Requestor: ${req.userId}`);
        return res.status(403).json({ error: "Access denied" });
      }

      // Delete from database
      await storage.deleteSong(songId);

      console.log(`✅ Song deleted successfully: ${songId}`);
      res.json({ success: true });
    } catch (error) {
      console.error('Delete song error:', error);
      res.status(500).json({ error: "Failed to delete song" });
    }
  });

  // Get a public song (no auth required) - for social sharing
  router.get("/public/:id", async (req: Request, res: Response) => {
    try {
      const songId = req.params.id;
      const song = await storage.getSong(songId);
      
      if (!song) {
        return res.status(404).json({ error: "Song not found" });
      }
      
      if (!song.isPublic) {
        return res.status(403).json({ error: "This song is not public" });
      }
      
      // Get owner info for display
      let artistName = "Unknown Artist";
      if (song.userId) {
        const owner = await storage.getUser(song.userId);
        if (owner) {
          artistName = owner.username || "Unknown Artist";
        }
      }
      
      // Return only safe public fields
      res.json({
        id: song.id,
        name: song.name,
        accessibleUrl: song.accessibleUrl,
        duration: song.duration,
        genre: song.genre,
        mood: song.mood,
        uploadDate: song.uploadDate,
        artistName,
      });
    } catch (error) {
      console.error('Get public song error:', error);
      res.status(500).json({ error: "Failed to fetch song" });
    }
  });

  // Toggle song public status (auth required, owner only)
  router.patch("/:id/public", async (req: Request, res: Response) => {
    if (!req.userId) {
      if (!allowGuestUploads) {
        return res.status(401).json({ error: "Authentication required" });
      }
      req.userId = await getGuestUserId(storage);
    }

    try {
      const songId = req.params.id;
      const { isPublic } = req.body;
      
      if (typeof isPublic !== 'boolean') {
        return res.status(400).json({ error: "isPublic must be a boolean" });
      }

      const song = await storage.getSong(songId);
      if (!song) {
        return res.status(404).json({ error: "Song not found" });
      }

      if (song.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }

      const updated = await storage.updateSong(songId, { isPublic });
      console.log(`🔓 Song ${songId} public status set to: ${isPublic}`);
      
      res.json({ 
        success: true, 
        isPublic: updated.isPublic,
        shareUrl: isPublic ? `/s/${songId}` : null
      });
    } catch (error) {
      console.error('Toggle public error:', error);
      res.status(500).json({ error: "Failed to update song" });
    }
  });

  // Get all songs for current user
  router.get("/", async (req: Request, res: Response) => {
    // Use guest user for anonymous requests
    if (!req.userId) {
      if (!allowGuestUploads) {
        return res.status(401).json({ error: "Authentication required" });
      }
      req.userId = await getGuestUserId(storage);
      console.log('✅ Using guest user ID for song list:', req.userId);
    }
    
    try {
      const songs = await storage.getUserSongs(req.userId!);
      // The audio itself is megabytes a song; players stream it from its url.
      res.json(songs.map(({ audioData: _audio, ...song }) => song));
    } catch (error) {
      console.error('Failed to fetch songs:', error);
      res.status(500).json({ error: "Failed to fetch songs" });
    }
  });

  // Analyze song endpoint - REAL ANALYSIS with AI
  router.post("/analyze", analysisLimiter, async (req: Request, res: Response) => {
    // Use guest user for anonymous analysis (same as upload)
    if (!req.userId) {
      if (!allowGuestUploads) {
        return res.status(401).json({ error: "Authentication required" });
      }
      console.warn('⚠️ No auth - using guest user for song analysis');
      req.userId = await getGuestUserId(storage);
      console.log('✅ Using guest user ID for analysis:', req.userId);
    }

    try {
      const { songId } = req.body;
      const lyricsText = (req.body.transcript || req.body.lyrics || req.body.lyricsText || '').toString();

      if (!songId || typeof songId !== 'string') {
        return res.status(400).json({ error: "Missing songId" });
      }

      // The song's own saved name and address, never the ones the caller sent.
      const song = await storage.getSong(songId);
      if (!song || song.userId !== req.userId) {
        return res.status(404).json({ error: "Song not found" });
      }
      const songName = song.name;

      // Download the audio file temporarily for analysis
      let source: AnalysisSource;
      try {
        source = await openForAnalysis([song.accessibleUrl, song.originalUrl]);
      } catch (downloadError) {
        console.error('❌ Download failed:', downloadError);
        throw new Error(`Failed to download audio file: ${downloadError instanceof Error ? downloadError.message : 'Unknown error'}`);
      }
      
      try {
        // Extract metadata using music-metadata
        console.log('📊 Extracting metadata...');
        const metadata = await parseFile(source.path);
        
        // Extract useful information
        const duration = metadata.format.duration || 0;
        const bitrate = metadata.format.bitrate || 0;
        const sampleRate = metadata.format.sampleRate || 0;
        const codec = metadata.format.codec || 'unknown';
        
        console.log('✅ Metadata extracted:', { duration, bitrate, sampleRate, codec });

        // Use AI to analyze the audio
        console.log('🤖 Sending to AI for analysis...');
        const analysis: Record<string, any> = {
          songId,
          songName,
          ...await analyzeSong({ path: source.path, name: songName, duration, bitrate, sampleRate, codec, lyrics: lyricsText }),
        };

        // Update song in database with analysis
        await storage.updateSongAnalysis(songId, {
          estimatedBPM: analysis.estimatedBPM ?? undefined,
          keySignature: analysis.keySignature ?? undefined,
          genre: analysis.genre,
          mood: analysis.mood,
          structure: analysis.structure,
          instruments: analysis.instruments,
          analysisNotes: analysis.analysis_notes
        });

        console.log('✅ Song analysis saved to database');

        console.log('📤 SENDING TO FRONTEND - Has vocalAnalysis?', !!analysis.vocalAnalysis);
        console.log('📤 SENDING TO FRONTEND - Has lyricsQuality?', !!analysis.lyricsQuality);
        console.log('📤 SENDING TO FRONTEND - Keys:', Object.keys(analysis));

        res.json(analysis);
      } finally {
        await source.done();
      }
    } catch (error) {
      console.error('❌ Song analysis error:', error);
      res.status(500).json({
        error: "Failed to analyze song",
        message: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  // Serve song audio — tries disk first, falls back to DB-persisted audio_data
  router.get("/:id/audio", async (req: Request, res: Response) => {
    try {
      const songId = req.params.id;
      const song = await storage.getSong(songId);
      if (!song) {
        return res.status(404).json({ error: "Song not found" });
      }

      // Try disk first (fastest). The address came from whoever saved the song, so only
      // the resolver, which never leaves the audio folder, may turn it into a file.
      const diskPath = songFilePath(song.accessibleUrl || song.originalUrl);

      if (diskPath && existsSync(diskPath) && statSync(diskPath).isFile()) {
        const ext = (song.format || '').toLowerCase();
        let mime = song.mimeType || 'application/octet-stream';
        if (!song.mimeType) {
          if (ext === 'mp3') mime = 'audio/mpeg';
          else if (ext === 'wav') mime = 'audio/wav';
          else if (ext === 'm4a' || ext === 'mp4' || ext === 'aac') mime = 'audio/mp4';
          else if (ext === 'ogg') mime = 'audio/ogg';
          else if (ext === 'flac') mime = 'audio/flac';
        }
        const stat = statSync(diskPath);
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', stat.size);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');
        return createReadStream(diskPath).pipe(res);
      }

      // Disk file gone (ephemeral storage wiped) — serve from DB
      if (song.audioData) {
        const audioBuffer = Buffer.from(song.audioData, 'base64');
        const mime = song.mimeType || 'audio/mpeg';
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Length', audioBuffer.length);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=3600');

        // Also restore to disk so subsequent requests are fast
        if (diskPath) {
          try {
            mkdirSync(join(diskPath, '..'), { recursive: true });
            const fs = await import('fs');
            fs.writeFileSync(diskPath, audioBuffer);
            console.log(`♻️ Restored audio to disk from DB: ${diskPath}`);
          } catch (restoreErr) {
            console.warn('⚠️ Could not restore audio to disk:', restoreErr);
          }
        }

        return res.end(audioBuffer);
      }

      // No audio anywhere
      console.error(`❌ No audio available for song ${songId} — not on disk or in DB`);
      res.status(404).json({ error: "Audio file no longer available. Please re-upload the song." });
    } catch (error) {
      console.error('Error serving song audio:', error);
      res.status(500).json({ error: "Failed to serve audio" });
    }
  });

  // Serve converted audio files
  // Note: Security is handled at upload time. Converted files use random IDs
  // that are only known if you uploaded the song or have the URL.
  router.get("/converted/:fileId(*)", async (req: Request, res: Response) => {
    try {
      const fileId = decodeURIComponent(req.params.fileId);
      console.log(`🔄 Serving converted file: ${fileId}`);
      
      const objectsDir = process.env.LOCAL_OBJECTS_DIR || join(process.cwd(), 'objects');
      const convertedDir = join(objectsDir, 'converted');
      
      // Use consistent sanitization for file path
      const safeFileId = fileId.replace(/[^a-zA-Z0-9-_\.]/g, '_');
      const filePath = join(convertedDir, `${safeFileId}.mp3`);

      // Security: ensure file is in converted directory (prevent path traversal)
      const resolvedPath = resolve(filePath);
      const resolvedDir = resolve(convertedDir);
      if (!resolvedPath.startsWith(resolvedDir)) {
        return res.status(403).json({ error: "Access denied" });
      }

      // If converted file exists, serve it
      if (existsSync(filePath)) {
        console.log(`✅ Serving converted MP3: ${filePath}`);
        
        const stat = statSync(filePath);
        const fileSize = stat.size;
        const range = req.headers.range;
        
        // iOS Safari requires Accept-Ranges and proper range request handling
        if (range) {
          // Handle range request (iOS Safari needs this for audio)
          const parts = range.replace(/bytes=/, "").split("-");
          const start = parseInt(parts[0], 10);
          const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
          const chunkSize = (end - start) + 1;
          
          console.log(`📱 Range request: ${start}-${end}/${fileSize}`);
          
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunkSize,
            'Content-Type': 'audio/mpeg',
            'Cache-Control': 'public, max-age=86400',
          });
          
          const stream = createReadStream(filePath, { start, end });
          return stream.pipe(res);
        } else {
          // Normal request
          res.setHeader('Content-Type', 'audio/mpeg');
          res.setHeader('Content-Length', fileSize);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Cache-Control', 'public, max-age=86400');
          const stream = createReadStream(filePath);
          return stream.pipe(res);
        }
      }

      // File doesn't exist
      console.log(`❌ Converted file not found: ${filePath}`);
      res.status(404).json({ error: "File not found" });
    } catch (error) {
      console.error('Error serving converted file:', error);
      res.status(500).json({ error: "Failed to serve file" });
    }
  });

  // Serve audio files for playback — streams browser-playable formats directly,
  // only converts via ffmpeg when the format truly needs it.
  router.get("/convert-and-play/:fileId(*)", analysisLimiter, async (req: Request, res: Response) => {
    try {
      const fileId = decodeURIComponent(req.params.fileId);
      console.log(`🔄 Convert-and-play request for: ${fileId}`);
      
      const objectsDir = process.env.LOCAL_OBJECTS_DIR || join(process.cwd(), 'objects');
      const sourcePath = sanitizePath(fileId, objectsDir);
      
      if (!sourcePath || !existsSync(sourcePath)) {
        console.error(`❌ Source file not found: ${sourcePath}`);
        return res.status(404).json({ error: "Source file not found" });
      }

      // Browsers natively support these formats — serve directly, no conversion
      const ext = fileId.split('.').pop()?.toLowerCase() || '';
      const browserPlayable: Record<string, string> = {
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
        mp4: 'audio/mp4',
        aac: 'audio/aac',
        wav: 'audio/wav',
        ogg: 'audio/ogg',
        webm: 'audio/webm',
        flac: 'audio/flac',
      };

      if (browserPlayable[ext]) {
        console.log(`▶️ Serving ${ext} directly (browser-playable): ${sourcePath}`);
        res.setHeader('Content-Type', browserPlayable[ext]);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return createReadStream(sourcePath).pipe(res);
      }

      // Non-browser format — try ffmpeg conversion
      const convertedDir = join(objectsDir, 'converted');
      const safeFileId = fileId.replace(/[^a-zA-Z0-9-_\.]/g, '_');
      const convertedPath = join(convertedDir, `${safeFileId}.mp3`);

      // Check if already converted
      if (existsSync(convertedPath)) {
        console.log(`✅ Already converted, serving: ${convertedPath}`);
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        return createReadStream(convertedPath).pipe(res);
      }

      if (!existsSync(convertedDir)) {
        mkdirSync(convertedDir, { recursive: true });
      }
      
      console.log(`🎵 Converting: ${sourcePath} → ${convertedPath}`);
      
      await new Promise<void>((resolve, reject) => {
        ffmpeg(sourcePath)
          .toFormat('mp3')
          .audioCodec('libmp3lame')
          .audioBitrate('192k')
          .on('start', (cmd: string) => console.log('🎬 FFmpeg:', cmd))
          .on('error', (err: Error) => {
            console.error('❌ FFmpeg error:', err.message);
            reject(err);
          })
          .on('end', () => {
            console.log('✅ Conversion complete');
            resolve();
          })
          .save(convertedPath);
      });
      
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      createReadStream(convertedPath).pipe(res);
      
    } catch (error: any) {
      console.error('Convert-and-play error:', error);
      const msg = error?.message || '';
      if (msg.includes('Cannot find ffmpeg') || msg.includes('ENOENT')) {
        return res.status(503).json({ 
          error: "FFmpeg not available",
          message: "This audio format requires conversion but ffmpeg is not installed on this server."
        });
      }
      res.status(500).json({ error: "Conversion failed" });
    }
  });

  // ===== MUSIC GENERATION ENDPOINTS (ACE-Step; paths kept as /suno/* for the
  // ace<->suno transport bridge and existing clients) =====

  // Generate Music from Scratch with Suno
  router.post("/suno/generate", requireCredits(CREDIT_COSTS.SONG_GENERATION, storage), async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ error: "Please log in" });
    }

    try {
      const {
        prompt,
        style,
        title,
        customMode = true,
        instrumental = false,
        model = 'V4_5',
        negativeTags,
        vocalGender,
        waitForResult = false,
      } = req.body;

      if (!prompt && !style) {
        return res.status(400).json({ error: "Either prompt or style is required" });
      }

      console.log('🎵 Suno Generate:', { prompt: prompt?.substring(0, 50), style, model, instrumental });

      // ═══ ACE-Step first (our own worker) — silent fallback to Suno ═══
      // In customMode the prompt IS the lyrics; style carries the sound. ACE
      // taskIds wear an `ace:` prefix so /suno/status can serve them too.
      try {
        if (await isWorkerReady()) {
          const aceReq = {
            prompt: [style, instrumental ? 'instrumental' : 'with vocals', 'high fidelity, studio quality']
              .filter(Boolean).join(', '),
            lyrics: instrumental ? undefined : (prompt || undefined),
            audioDuration: 120,
            inferStep: 30,
            instrumental: Boolean(instrumental),
          };
          if (waitForResult) {
            const job = await generateAndWait(aceReq);
            const tracks = aceJobToSunoTracks(job, title || 'AI Generated Track');
            if (tracks.length > 0) {
              await deductCredits(req, 'Song generation', { renderJobId: job.jobId });
              return res.json({ success: true, taskId: aceTaskId(job.jobId), status: 'complete', tracks });
            }
            console.warn('[aceFirst] songs:suno-generate fell back: completed without audio');
          } else {
            const jobId = await submitGeneration(aceReq);
            await deductCredits(req, 'Song generation', { renderJobId: jobId });
            return res.json({
              success: true,
              taskId: aceTaskId(jobId),
              status: 'pending',
              message: 'Generation started. Poll /api/songs/suno/status with the taskId to check progress.',
            });
          }
        } else {
          console.log('[aceFirst] songs:suno-generate fell back: worker not ready');
        }
      } catch (aceErr: any) {
        console.warn('[aceFirst] songs:generate fell back:', aceErr?.message || aceErr);
      }

      // ACE-Step is the only generation backend now (Suno removed). If the worker
      // is not ready or a render failed above, there is nothing to fall back to.
      return res.status(503).json({
        error: 'Music generation is temporarily unavailable. Please try again shortly.',
      });
    } catch (error: any) {
      console.error('Song generate error:', error);
      res.status(500).json({ error: error.message || "Failed to generate music" });
    }
  });

  // Separate Vocals - Extract vocals and instrumentals (LOCAL - uses file upload, no URL needed)
  router.post("/separate", requireCredits(CREDIT_COSTS.STEM_SEPARATION, storage), async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ error: "Please log in" });
    }

    try {
      const { songUrl, stemCount = 2 } = req.body;
      console.log('🎵 Local Stem Separation:', { songUrl, stemCount });

      if (!songUrl) {
        return res.status(400).json({ error: "Missing songUrl" });
      }

      if (!stemSeparationService.isConfigured()) {
        return res.status(503).json({ 
          error: "Stem separation not configured",
          message: "REPLICATE_API_TOKEN is required for stem separation"
        });
      }

      // Use the new local file-based separation
      const result = await stemSeparationService.separateStems(songUrl, stemCount as 2 | 4);

      if (!result.success) {
        return res.status(500).json({ error: result.error });
      }

      await deductCredits(req, 'Stem separation');

      res.json({
        success: true,
        stems: {
          vocals: result.vocals,
          instrumental: result.instrumental,
          drums: result.drums,
          bass: result.bass,
          other: result.other,
        },
        jobId: result.jobId
      });
    } catch (error) {
      console.error('Stem separation error:', error);
      res.status(500).json({ error: "Failed to separate stems" });
    }
  });

  // Get generation job status. ACE-Step jobs travel through this polling flow
  // with an ace: prefix; the path is kept at /suno/status so existing clients
  // (and the ace<->suno transport bridge) work unchanged.
  router.post("/suno/status", async (req: Request, res: Response) => {
    try {
      const { taskId } = req.body;

      if (isAceTaskId(taskId)) {
        const job = await pollJob(rawAceJobId(taskId));
        if (job.status === 'error') await refundFailedRender(storage, req.userId, rawAceJobId(taskId));
        return res.json(aceJobToSunoStatusData(job, 'AI Generated Track'));
      }

      // Suno removed — only ACE task IDs are valid here now.
      return res.status(400).json({ error: 'Unknown or unsupported taskId' });
    } catch (error) {
      console.error('Song status error:', error);
      res.status(500).json({ error: "Failed to get status" });
    }
  });

  // ===== MIGRATION ENDPOINT =====
  // Fix old uploaded tracks that weren't converted to MP3
  router.post("/migrate-old-tracks", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ error: "Authentication required" });
    }

    try {
      console.log('🔄 Starting migration of old tracks for user:', req.userId);
      
      const userSongs = await storage.getUserSongs(req.userId);
      const songsToMigrate: any[] = [];
      const migratedSongs: any[] = [];
      const failedSongs: any[] = [];

      // Find songs that need migration (non-MP3 or missing converted URL)
      for (const song of userSongs) {
        const accessibleUrl = song.accessibleUrl || '';
        const format = (song.format || '').toLowerCase();
        
        // Check if already converted
        const isConverted = accessibleUrl.includes('/api/songs/converted/');
        const isMp3 = format === 'mp3' || accessibleUrl.toLowerCase().endsWith('.mp3');
        
        if (!isConverted && !isMp3 && song.originalUrl) {
          songsToMigrate.push(song);
        }
      }

      console.log(`📋 Found ${songsToMigrate.length} songs to migrate`);

      // Convert each song
      for (const song of songsToMigrate) {
        try {
          console.log(`🔄 Converting: ${song.name} (${song.format || 'unknown format'})`);
          
          // Attempt conversion
          const convertedUrl = await convertToMp3(song.originalUrl);
          
          // Update the song in database
          await storage.updateSong(song.id, {
            accessibleUrl: convertedUrl,
            format: 'mp3'
          });
          
          migratedSongs.push({
            id: song.id,
            name: song.name,
            oldUrl: song.accessibleUrl,
            newUrl: convertedUrl
          });
          
          console.log(`✅ Migrated: ${song.name}`);
        } catch (conversionError) {
          console.error(`❌ Failed to migrate ${song.name}:`, conversionError);
          failedSongs.push({
            id: song.id,
            name: song.name,
            error: conversionError instanceof Error ? conversionError.message : 'Unknown error'
          });
        }
      }

      res.json({
        success: true,
        totalFound: songsToMigrate.length,
        migrated: migratedSongs.length,
        failed: failedSongs.length,
        migratedSongs,
        failedSongs
      });
    } catch (error) {
      console.error('Migration error:', error);
      res.status(500).json({
        error: "Migration failed",
        message: error instanceof Error ? error.message : "Unknown error"
      });
    }
  });

  // Check migration status for a user's songs
  router.get("/migration-status", async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ error: "Authentication required" });
    }

    try {
      const userSongs = await storage.getUserSongs(req.userId);
      
      const stats = {
        total: userSongs.length,
        converted: 0,
        needsMigration: 0,
        mp3Native: 0,
        songs: [] as any[]
      };

      for (const song of userSongs) {
        const accessibleUrl = song.accessibleUrl || '';
        const format = (song.format || '').toLowerCase();
        
        const isConverted = accessibleUrl.includes('/api/songs/converted/');
        const isMp3 = format === 'mp3' || accessibleUrl.toLowerCase().endsWith('.mp3');
        
        let status = 'unknown';
        if (isConverted) {
          stats.converted++;
          status = 'converted';
        } else if (isMp3) {
          stats.mp3Native++;
          status = 'mp3_native';
        } else {
          stats.needsMigration++;
          status = 'needs_migration';
        }

        stats.songs.push({
          id: song.id,
          name: song.name,
          format: song.format,
          status,
          accessibleUrl: song.accessibleUrl
        });
      }

      res.json(stats);
    } catch (error) {
      console.error('Migration status error:', error);
      res.status(500).json({ error: "Failed to get migration status" });
    }
  });

  // AI Auto-Master — runs the real ffmpeg mastering chain (loudness normalize,
  // dynamic leveling, fades) on a previously generated or uploaded audio file.
  // The client's AudioToolRouter "AI Auto Fix" calls this; a historical version
  // only returned a text plan and never processed audio — this one does.
  router.post("/auto-master", analysisLimiter, requireCredits(CREDIT_COSTS.AUDIO_MASTERING, storage), async (req: Request, res: Response) => {
    if (!req.userId) {
      return res.status(401).json({ error: "Authentication required" });
    }

    try {
      const { songUrl } = req.body ?? {};
      if (!songUrl || typeof songUrl !== "string") {
        return res.status(400).json({ error: "Missing songUrl" });
      }

      // resolveLocalAudioPath contains to the objects dir and verifies the
      // file exists — rejects external URLs and path traversal.
      const inputPath = resolveLocalAudioPath(songUrl);
      if (!inputPath) {
        return res.status(400).json({
          error: "Audio file not found or not accessible",
          message: "Only audio files stored in this workspace can be mastered.",
        });
      }

      const objectsDir = existsSync('/data')
        ? resolve('/data', 'objects')
        : resolve(process.cwd(), 'objects');
      const mastersDir = join(objectsDir, 'masters');
      if (!existsSync(mastersDir)) mkdirSync(mastersDir, { recursive: true });

      const masterFileName = `auto-master-${Date.now()}-${req.userId}.mp3`;
      const outputPath = join(mastersDir, masterFileName);

      await masterAudioFile(inputPath, outputPath);

      // Deduct credits only after the master file is actually produced
      if (req.creditService && req.creditCost) {
        await req.creditService.deductCredits(
          req.userId,
          req.creditCost,
          'Audio auto-master',
          { songUrl },
        );
      }

      const fixedAudioUrl = `/api/internal/uploads/masters/${masterFileName}`;
      res.json({
        success: true,
        fixesApplied: 3,
        fixedAudioUrl,
        downloadUrl: fixedAudioUrl,
        explanation:
          `Loudness normalized to ${MASTERING_DEFAULTS.targetLufs} LUFS ` +
          `(true peak ${MASTERING_DEFAULTS.truePeak} dBTP), dynamic level ` +
          `correction applied, and short fades added to head/tail.`,
      });
    } catch (error) {
      console.error("Auto-master failed:", error);
      res.status(500).json({
        error: error instanceof Error ? error.message : "Auto-master failed",
      });
    }
  });

  return router;
}

// Basic SSRF guardrails for external fetches
function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (!hostname) return true;
  if (lower === "localhost" || lower === "127.0.0.1" || lower === "::1") return true;
  if (lower.endsWith(".local")) return true;

  // Block common private ranges
  if (isIP(hostname)) {
    if (hostname.startsWith("10.") || hostname.startsWith("127.") || hostname.startsWith("192.168.")) return true;
    if (hostname.startsWith("169.254.")) return true; // link-local
    const parts = hostname.split(".");
    if (parts.length >= 2) {
      const [a, b] = parts.map(Number);
      if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    }
  }
  // Basic IPv6 private ranges
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80") || lower.startsWith("::ffff:127.")) {
    return true;
  }

  return false;
}

/** Where a saved song's file belongs on this server, or null when its address is not one of ours. */
function songFilePath(url: string | null): string | null {
  const ours = /\/(?:api\/internal\/uploads|api\/songs\/converted|objects)\/[^?]+/.exec(url ?? '');
  return ours && resolveLocalAudioPath(ours[0], { allowMissing: true });
}

interface AnalysisSource {
  path: string;
  done: () => Promise<void>;
}

/** A song on this server is read where it is; anything else is downloaded to a file with a name of ours. */
async function openForAnalysis(urls: Array<string | null>): Promise<AnalysisSource> {
  for (const url of urls) {
    const local = resolveLocalAudioPath(url);
    if (local) return { path: local, done: async () => {} };
  }
  const remote = urls.find((url) => url && /^https?:/i.test(url));
  if (!remote) throw new Error('Audio file not found');

  const check = isAllowedUrl(remote);
  if (!check.valid || !check.parsed) throw new Error(check.error || "URL not allowed");
  const response = await fetch(check.parsed.toString());
  if (!response.ok) throw new Error(`Failed to download audio file: ${response.statusText}`);

  const tempDir = join(tmpdir(), 'codedswitch-analysis');
  mkdirSync(tempDir, { recursive: true });
  const path = join(tempDir, randomUUID());
  await writeFile(path, await response.buffer());
  return { path, done: () => unlink(path).catch(() => {}) };
}

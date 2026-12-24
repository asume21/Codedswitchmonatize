import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import { ApprovedSounds, mountApprovedSounds, soundSourceFor, type SoundEntry } from '../approvedSounds'

const FLUTE = 'client/public/soundfonts/flute-mp3/C4.mp3'
const PIANO = 'client/public/soundfonts/acoustic_grand_piano-mp3/C4.mp3'
const SNARE = 'server/Assets/organism-kits/k/Snare - One.wav'
const SPARE = 'server/Assets/drums/cymatics/snare.wav'
const BAD = 'audio/samples/bad.wav'
const list = (): Record<string, SoundEntry> => ({
  [FLUTE]: { verdict: 'fixed', kind: 'note', instrument: 'soundfont:flute', midi: 60, file: 'server/Assets/approved/flute.flac', bytes: 5, sha: 'abc' },
  [PIANO]: { verdict: 'passed', kind: 'note', instrument: 'soundfont:acoustic_grand_piano', midi: 60, file: PIANO, bytes: 5 },
  [SNARE]: { verdict: 'passed', kind: 'hit', role: 'snare', file: SNARE, bytes: 5 },
  [SPARE]: { verdict: 'passed', kind: 'hit', role: 'snare', file: SPARE, bytes: 5 },
  [BAD]: { verdict: 'rejected', kind: 'hit', role: 'snare', why: ['does not open'] },
})

describe('approved sounds', () => {
  let root: string
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), text)
  }
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'sounds-'))
    put('server/Assets/approved/flute.flac', 'fixed')
    put(FLUTE, 'orig!')
    for (const f of [PIANO, SNARE, SPARE]) put(f, 'sound')
    put('secret.wav', 'secret')
  })
  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('plays the fixed copy, not the original', () => {
    expect(new ApprovedSounds(root, list()).resolve(FLUTE)).toEqual({ file: 'server/Assets/approved/flute.flac', status: 'approved' })
  })

  it('swaps a missing note for the same note on a backup, and says so', () => {
    fs.rmSync(path.join(root, 'server/Assets/approved/flute.flac'))
    const sounds = new ApprovedSounds(root, list())
    expect(sounds.resolve(FLUTE)).toMatchObject({ file: PIANO, status: 'backup', warning: 'C4.mp3 is missing or damaged. Playing C4.mp3 instead.' })
    expect(sounds.audit().problems).toHaveLength(1)
  })

  it('treats an empty or cut-short file as missing', () => {
    put(SNARE, '')
    expect(new ApprovedSounds(root, list()).resolve(SNARE)).toMatchObject({ file: SPARE, status: 'backup' })
  })

  it('never offers or plays a rejected sound', () => {
    put(BAD, 'noise')
    const sounds = new ApprovedSounds(root, list())
    expect(sounds.usable(BAD)).toBeNull()
    expect(sounds.resolve(BAD)).toMatchObject({ file: SPARE, status: 'backup' })
  })

  it('maps every kind of sound address', () => {
    expect(soundSourceFor('/soundfonts/flute-mp3/C4.mp3', {})).toBe(FLUTE)
    expect(soundSourceFor('/api/organism/kits/k/samples/Snare%20-%20One.wav', {})).toBe(SNARE)
    expect(soundSourceFor('/api/loops/file', { p: 'SSO_Harp/SSO_Harp_A2.ogg' })).toBe('audio/loops/SSO_Harp/SSO_Harp_A2.ogg')
    expect(soundSourceFor('/api/neumann-bass/0000.wav', {})).toBe('server/Assets/neumann-bass/0000.wav')
    expect(soundSourceFor('/api/organism/kits', {})).toBeNull()
    expect(soundSourceFor('/assets/logo.png', {})).toBeNull()
    expect(soundSourceFor('/api/samples/%E0%A4%A', {})).toBeNull()
  })

  it('cannot be tricked into serving a file that is not on the list', async () => {
    const app = express()
    mountApprovedSounds(app, new ApprovedSounds(root, list()))
    const server = app.listen(0)
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      for (const url of ['/api/loops/file?p=../../secret.wav', '/api/loops/file?p=..%5C..%5Csecret.wav', '/assets/..%2F..%2Fsecret.wav',
        '/api/loops/pack-audio?p=/etc/x.wav', '/soundfonts/__proto__.wav', '/api/loops/file?p=a.wav&p=b.wav']) {
        const response = await fetch(base + url)
        expect(response.status, url).toBe(404)
        expect(await response.text()).not.toContain('secret\n')
      }
      const good = await fetch(`${base}/soundfonts/flute-mp3/C4.mp3`)
      expect(good.headers.get('content-type')).toBe('audio/flac')
      expect(good.headers.get('x-sound')).toBe('approved')
      expect(await good.text()).toBe('fixed')
      expect(await (await fetch(`${base}/api/sounds/status`)).json()).toMatchObject({ listed: 5, rejected: 1, missing: 0 })
    } finally {
      server.close()
    }
  })
})

describe('the real approved list', () => {
  const sounds = new ApprovedSounds()

  it('has every sound it promises, on disk', () => {
    const audit = sounds.audit()
    expect(audit.listed).toBeGreaterThan(3000)
    expect(audit.problems).toEqual([])
  }, 30_000)

  it('has every note of every backup instrument', () => {
    const notes = [3, 4, 5].flatMap((octave) => ['C', 'Eb', 'Gb', 'A'].map((n) => `${n}${octave}`))
    const folders = fs.readdirSync(path.join(process.cwd(), 'client/public/soundfonts')).filter((f) => f.endsWith('-mp3'))
    const missing = folders.flatMap((folder) => notes.filter((n) => sounds.resolve(`client/public/soundfonts/${folder}/${n}.mp3`).status !== 'approved').map((n) => `${folder}/${n}`))
    expect(missing).toEqual([])
  })
})

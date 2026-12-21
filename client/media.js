const media = (() => {
  const ctx = new AudioContext({ sampleRate: 48000 }),
    decoders = new Map(),
    active = new Map(),
    clocks = new Map(),
    talk = new Map()
  const audio = { codec: 'opus', sampleRate: 48000, numberOfChannels: 2 },
    video = { codec: 'vp8' }
  const master = ctx.createGain()
  master.connect(ctx.destination)
  let micStream,
    screenStream,
    micRequest = 0,
    sessionId = 0
  const gains = new Map()
  function mix(uid) {
    if (!gains.has(uid)) {
      const gain = ctx.createGain()
      gain.connect(master)
      gains.set(uid, gain)
    }
    const node = gains.get(uid),
      v = volumeOf(uid)
    node.gain.value = v.muted ? 0 : v.volume / 100
    return node
  }
  async function output() {
    master.gain.value = deaf ? 0 : prefs.outputGain / 100
    if (ctx.sinkId !== (prefs.output || '')) await ctx.setSinkId(prefs.output || '')
  }
  function chime() {
    const tone = ctx.createOscillator(),
      v = ctx.createGain()
    tone.connect(v)
    v.connect(master)
    tone.frequency.value = 740
    v.gain.setValueAtTime(0.12, ctx.currentTime)
    v.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28)
    tone.start()
    tone.stop(ctx.currentTime + 0.3)
  }
  function stop(kind) {
    const task = active.get(kind)
    if (task) {
      active.delete(kind)
      task.reader.cancel().catch(() => {})
      task.src?.disconnect()
      task.dest?.stream.getTracks().forEach((t) => t.stop())
      if (task.encoder.state !== 'closed') task.encoder.close()
    }
  }
  function stopMic() {
    micRequest++
    stop(1)
    micStream?.getTracks().forEach((t) => t.stop())
    micStream = null
  }
  function stopScreen() {
    stop(2)
    stop(4)
    screenStream?.getTracks().forEach((t) => t.stop())
    screenStream = null
  }
  function reset() {
    sessionId++
    stopMic()
    stopScreen()
    for (const g of gains.values()) g.disconnect()
    gains.clear()
    for (const d of decoders.values()) if (d.state !== 'closed') d.close()
    decoders.clear()
    clocks.clear()
  }
  function pump(track, kind, config) {
    const isVideo = kind === 2
    const task = {}
    if (!isVideo) {
      task.src = ctx.createMediaStreamSource(new MediaStream([track]))
      task.dest = ctx.createMediaStreamDestination()
      const level = ctx.createGain()
      level.gain.value = kind === 1 ? prefs.inputGain / 100 : 1
      task.src.connect(level)
      level.connect(task.dest)
      track = task.dest.stream.getAudioTracks()[0]
    }
    task.reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
    function error(e) {
      if (active.get(kind) !== task) return
      if (kind === 1) {
        stopMic()
        send({ t: 'mute', value: true })
      } else {
        stopScreen()
        send({ t: 'live', value: false })
      }
      notice(e.message)
    }
    task.encoder = new (isVideo ? VideoEncoder : AudioEncoder)({
      error,
      output: (c) => {
        if (active.get(kind) !== task) return
        const packet = new Uint8Array(5 + c.byteLength)
        packet[0] = isVideo && c.type === 'key' ? 3 : kind
        c.copyTo(packet.subarray(5))
        send(packet)
      },
    })
    active.set(kind, task)
    if (!isVideo) task.encoder.configure({ ...audio, bitrate: 96000 })
    let last = -Infinity
    ;(async () => {
      while (active.get(kind) === task) {
        const { value: f, done } = await task.reader.read()
        if (done) break
        try {
          if (task.encoder.encodeQueueSize > 5) continue
          if (isVideo) {
            // Window captures can change aspect ratio mid-stream.
            if (config.width !== f.displayWidth || config.height !== f.displayHeight) {
              config.width = f.displayWidth
              config.height = f.displayHeight
              task.encoder.configure(config)
              last = -Infinity
            }
            const keyFrame = f.timestamp - last > 1500000
            if (keyFrame) last = f.timestamp
            task.encoder.encode(f, { keyFrame })
          } else task.encoder.encode(f)
        } finally {
          f.close()
        }
      }
    })().catch(error)
  }
  async function startMic() {
    stopMic()
    const request = micRequest
    await ctx.resume()
    const room = me()?.room
    if (!room || request !== micRequest) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: prefs.input ? { exact: prefs.input } : undefined,
        echoCancellation: prefs.echo,
        noiseSuppression: prefs.noise,
        autoGainControl: prefs.agc,
      },
    })
    if (request !== micRequest || room !== me()?.room) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    micStream = stream
    const track = stream.getAudioTracks()[0]
    track.onended = () => {
      stopMic()
      send({ t: 'mute', value: true })
    }
    pump(track, 1)
    send({ t: 'mute', value: false })
  }
  async function startScreen(id, sound, height, fps) {
    const current = sessionId
    const room = me()?.room
    await ctx.resume()
    await bridge.choose({ id, audio: sound })
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { height: { max: height }, frameRate: { max: fps } },
      audio: sound,
    })
    if (current !== sessionId || !room || room !== me()?.room) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    stopScreen()
    screenStream = stream
    const track = stream.getVideoTracks()[0]
    track.onended = () => {
      stopScreen()
      send({ t: 'live', value: false })
    }
    send({ t: 'live', value: true })
    pump(track, 2, {
      ...video,
      framerate: fps,
      bitrate: height === 1080 ? 6500000 : 3000000,
      latencyMode: 'realtime',
    })
    if (stream.getAudioTracks().length) pump(stream.getAudioTracks()[0], 4)
  }
  function receive(packet) {
    const kind = packet[0],
      id = new DataView(packet.buffer, packet.byteOffset).getUint32(1)
    const user = state?.users.find((u) => u.id === id && u.room === me()?.room)
    if (!user) return
    const visual = kind === 2 || kind === 3,
      k = id + '-' + (visual ? 2 : kind)
    if (visual && (!$('screen' + id) || !user.live)) return
    let d = decoders.get(k)
    if (!d) {
      if (kind === 2) return
      d = new (visual ? VideoDecoder : AudioDecoder)({
        error: () => decoders.delete(k),
        output: (f) => {
          try {
            if (visual) {
              const c = $('screen' + id)
              if (!c) return
              if (c.width !== f.displayWidth || c.height !== f.displayHeight) {
                c.width = f.displayWidth
                c.height = f.displayHeight
              }
              c.getContext('2d').drawImage(f, 0, 0)
            } else {
              const b = ctx.createBuffer(f.numberOfChannels, f.numberOfFrames, f.sampleRate)
              for (let i = 0; i < f.numberOfChannels; i++)
                f.copyTo(b.getChannelData(i), { format: 'f32-planar', planeIndex: i })
              const now = ctx.currentTime
              let at = clocks.get(k) || 0
              if (at < now || at > now + 0.35) at = now + 0.045
              const src = ctx.createBufferSource()
              src.buffer = b
              src.connect(mix(user.uid))
              src.start(at)
              clocks.set(k, at + b.duration)
              if (
                kind === 1 &&
                !talk.has(id) &&
                b.getChannelData(0).some((v) => Math.abs(v) > 0.04)
              ) {
                $('user' + id)?.classList.add('talk')
                talk.set(
                  id,
                  setTimeout(() => {
                    talk.delete(id)
                    $('user' + id)?.classList.remove('talk')
                  }, 240),
                )
              }
            }
          } finally {
            f.close()
          }
        },
      })
      d.configure(visual ? video : audio)
      decoders.set(k, d)
    }
    d.decode(
      new (visual ? EncodedVideoChunk : EncodedAudioChunk)({
        type: kind === 2 ? 'delta' : 'key',
        timestamp: Math.round(performance.now() * 1000),
        data: packet.subarray(5),
      }),
    )
  }
  return {
    startMic,
    stopMic,
    startScreen,
    stopScreen,
    reset,
    receive,
    output,
    mix,
    chime,
    preview: () => screenStream,
    resume: () => ctx.resume(),
    deafen: (v) => (master.gain.value = v ? 0 : prefs.outputGain / 100),
  }
})()

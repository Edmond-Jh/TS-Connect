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
  let wake,
    lastMessage = -Infinity
  async function chime(type) {
    await ctx.resume()
    if (type === 'message') {
      if (ctx.currentTime - lastMessage < 0.25) return
      lastMessage = ctx.currentTime
      const gain = ctx.createGain()
      gain.gain.value = prefs.outputGain / 100
      gain.connect(ctx.destination)
      const at = ctx.currentTime
      for (const [hz, delay] of [
        [784, 0],
        [1046, 0.058],
      ]) {
        const note = ctx.createOscillator(),
          envelope = ctx.createGain(),
          t = at + delay
        note.frequency.value = hz
        note.connect(envelope).connect(gain)
        envelope.gain.setValueAtTime(0, t)
        envelope.gain.linearRampToValueAtTime(0.14, t + 0.006)
        envelope.gain.exponentialRampToValueAtTime(0.0001, t + 0.145)
        note.start(t)
        note.stop(t + 0.15)
        if (delay) note.onended = () => gain.disconnect()
      }
      return
    }
    if (type === 'poke') {
      try {
        wake ??= fetch('wake.wav')
          .then((r) => r.arrayBuffer())
          .then((b) => ctx.decodeAudioData(b))
        const src = ctx.createBufferSource()
        src.buffer = await wake
        src.connect(master)
        src.start()
        return
      } catch {
        wake = null
      }
    }
    const notes = {
      join: [
        [494, 0],
        [740, 0.09],
      ],
      share: [
        [392, 0],
        [587, 0.065],
        [784, 0.14],
        [988, 0.19],
      ],
      poke: [
        [659, 0],
        [880, 0.12],
        [1175, 0.26],
      ],
    }
    for (const [hz, delay] of notes[type]) {
      const tone = ctx.createOscillator(),
        v = ctx.createGain(),
        at = ctx.currentTime + delay
      tone.connect(v)
      v.connect(master)
      tone.frequency.value = hz
      v.gain.setValueAtTime(0, at)
      v.gain.linearRampToValueAtTime(0.105, at + 0.008)
      v.gain.exponentialRampToValueAtTime(0.0001, at + 0.34)
      tone.start(at)
      tone.stop(at + 0.35)
    }
  }
  function quiet(id) {
    clearTimeout(talk.get(id))
    talk.delete(id)
    $('user' + id)?.classList.remove('talk')
    if (id === me()?.id) $('who').classList.remove('talk')
  }
  function speaking(id, samples) {
    if (!samples.some((v) => Math.abs(v) > 0.04)) return
    clearTimeout(talk.get(id))
    $('user' + id)?.classList.add('talk')
    if (id === me()?.id) $('who').classList.add('talk')
    talk.set(
      id,
      setTimeout(() => quiet(id), 260),
    )
  }
  function stop(kind) {
    const task = active.get(kind)
    if (task) {
      active.delete(kind)
      task.reader?.cancel().catch(() => {})
      task.src?.disconnect()
      task.dest?.stream.getTracks().forEach((t) => t.stop())
      if (task.encoder.state !== 'closed') task.encoder.close()
    }
  }
  function stopMic() {
    quiet(me()?.id)
    micRequest++
    stop(1)
    micStream?.getTracks().forEach((t) => t.stop())
    micStream = null
  }
  function stopScreen() {
    sessionId++
    stop(2)
    stop(4)
    bridge.stopCapture()
    screenStream?.getTracks().forEach((t) => t.stop())
    screenStream = null
  }
  function reset() {
    sessionId++
    for (const id of talk.keys()) quiet(id)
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
    if (kind === 1) {
      task.src = ctx.createMediaStreamSource(new MediaStream([track]))
      task.dest = ctx.createMediaStreamDestination()
      const level = ctx.createGain()
      level.gain.value = kind === 1 ? prefs.inputGain / 100 : 1
      task.src.connect(level)
      level.connect(task.dest)
      track = task.dest.stream.getAudioTracks()[0]
    }
    if (track) task.reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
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
    if (kind === 4) {
      task.frames = 0
      return
    }
    let samples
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
          } else {
            if (!samples || samples.length !== f.numberOfFrames)
              samples = new Float32Array(f.numberOfFrames)
            f.copyTo(samples, { format: 'f32-planar', planeIndex: 0 })
            if (me()) speaking(me().id, samples)
            task.encoder.encode(f)
          }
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
    stopScreen()
    const current = sessionId
    const room = me()?.room
    await ctx.resume()
    if (current !== sessionId) return
    await bridge.choose({ id })
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { height: { max: height }, frameRate: { max: fps } },
      audio: false,
    })
    if (current !== sessionId || !room || room !== me()?.room) {
      stream.getTracks().forEach((t) => t.stop())
      return
    }
    screenStream = stream
    const track = stream.getVideoTracks()[0]
    track.onended = () => {
      stopScreen()
      send({ t: 'live', value: false })
    }
    if (sound) {
      pump(null, 4)
      await bridge.capture(sound)
      if (current !== sessionId || stream !== screenStream) {
        bridge.stopCapture()
        return
      }
    }
    send({ t: 'live', value: true })
    pump(track, 2, {
      ...video,
      framerate: fps,
      bitrate: height === 1080 ? 6500000 : 3000000,
      latencyMode: 'realtime',
    })
  }
  function screenAudio(bytes) {
    const task = active.get(4)
    if (!task || task.encoder.state !== 'configured' || task.encoder.encodeQueueSize > 5) return
    const f = new AudioData({
      format: 's16',
      sampleRate: 48000,
      numberOfFrames: 960,
      numberOfChannels: 2,
      timestamp: task.frames++ * 20000,
      data: bytes,
    })
    try {
      task.encoder.encode(f)
    } finally {
      f.close()
    }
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
              src.connect(mix(kind === 4 ? 'stream:' + user.uid : user.uid))
              src.start(at)
              clocks.set(k, at + b.duration)
              if (kind === 1) speaking(id, b.getChannelData(0))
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
    screenAudio,
    audioEnded: () => stop(4),
    talking: (id) => talk.has(id),
    output,
    mix,
    chime,
    preview: () => screenStream,
    resume: () => ctx.resume(),
    deafen: (v) => (master.gain.value = v ? 0 : prefs.outputGain / 100),
  }
})()

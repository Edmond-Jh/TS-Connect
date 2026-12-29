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
    viewers = 0,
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
      leave: [
        [622, 0],
        [415, 0.11],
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
      tone.type = type === 'share' ? 'triangle' : 'sine'
      if (type === 'leave') {
        tone.frequency.setValueAtTime(hz, at)
        tone.frequency.exponentialRampToValueAtTime(hz * 0.83, at + 0.2)
      } else tone.frequency.value = hz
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
  const dsp = 'node_modules/@sapphi-red/web-noise-suppressor/dist/'
  let rn, gate
  async function prepareFilters() {
    if (prefs.gate > -70)
      await (gate ??= ctx.audioWorklet.addModule(dsp + 'noiseGate/workletProcessor.js'))
    if (!prefs.enhanced) return
    rn ??= Promise.all([
      ctx.audioWorklet.addModule(dsp + 'rnnoise/workletProcessor.js'),
      fetch(dsp + 'rnnoise.wasm').then((r) => r.arrayBuffer()),
    ])
    const [, bytes] = await rn
    if (!WebAssembly.validate(bytes)) throw Error('RNNoise unavailable. Choose Standard in Audio.')
    return bytes
  }
  function stop(kind) {
    const task = active.get(kind)
    if (task) {
      active.delete(kind)
      task.reader?.cancel().catch(() => {})
      task.src?.disconnect()
      task.denoise?.port.postMessage('destroy')
      for (const node of task.filters || []) node.disconnect()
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
      task.filters = []
      let tail = task.src
      function add(node) {
        task.filters.push(node)
        tail.connect(node)
        tail = node
        node.onprocessorerror = () =>
          error(Error('Microphone filter failed. Choose Standard in Audio.'))
        return node
      }
      function worklet(name, options) {
        return new AudioWorkletNode(ctx, '@sapphi-red/web-noise-suppressor/' + name, {
          channelCount: 1,
          channelCountMode: 'explicit',
          outputChannelCount: [1],
          processorOptions: { maxChannels: 1, ...options },
        })
      }
      if (config) {
        const lowCut = add(ctx.createBiquadFilter())
        lowCut.type = 'highpass'
        lowCut.frequency.value = 85
        task.denoise = add(worklet('rnnoise', { wasmBinary: config }))
      }
      if (prefs.gate > -70)
        add(
          worklet('noise-gate', {
            openThreshold: prefs.gate,
            closeThreshold: prefs.gate - 5,
            holdMs: 240,
          }),
        )
      tail.connect(level)
      level.connect(task.dest)
      track = task.dest.stream.getAudioTracks()[0]
    }
    if (track) task.reader = new MediaStreamTrackProcessor({ track }).readable.getReader()
    function error(e) {
      if (active.get(kind) !== task) return
      if (kind === 1) {
        switchMic(false)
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
    if (isVideo) {
      task.config = config
      task.max = config.bitrate
      task.changed = performance.now()
    }
    let samples
    let last = -Infinity
    ;(async () => {
      while (active.get(kind) === task) {
        const { value: f, done } = await task.reader.read()
        if (done) break
        try {
          if (isVideo && !viewers) continue
          if (task.encoder.encodeQueueSize > 5) continue
          if (isVideo) {
            // Window captures can change aspect ratio mid-stream.
            if (config.width !== f.displayWidth || config.height !== f.displayHeight) {
              config.width = f.displayWidth
              config.height = f.displayHeight
              task.encoder.configure(config)
              last = -Infinity
            }
            if (
              task.autoRate &&
              config.bitrate < task.max &&
              performance.now() - task.changed > 10000
            ) {
              config.bitrate = Math.min(task.max, Math.round(config.bitrate * 1.15))
              task.changed = performance.now()
              task.reconfigure = true
            }
            if (task.reconfigure) {
              task.encoder.configure(config)
              task.reconfigure = false
              last = -Infinity
            }
            const keyFrame = task.forceKey || f.timestamp - last > 1200000
            task.forceKey = false
            if (keyFrame) last = f.timestamp
            task.encoder.encode(f, { keyFrame })
          } else {
            if (!samples || samples.length !== f.numberOfFrames)
              samples = new Float32Array(f.numberOfFrames)
            f.copyTo(samples, { format: 'f32-planar', planeIndex: 0 })
            if (prefs.gate > -70 && !samples.some((v) => Math.abs(v) > 0.00001)) {
              task.silence = (task.silence || 0) + f.numberOfFrames
              if (task.silence > 4800) continue
            } else task.silence = 0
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
    const filter = await prepareFilters()
    if (request !== micRequest || room !== me()?.room) return
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: prefs.input ? { exact: prefs.input } : undefined,
        echoCancellation: prefs.echo,
        noiseSuppression: prefs.noise && !prefs.enhanced,
        channelCount: 1,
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
      switchMic(false)
    }
    pump(track, 1, filter)
    send({ t: 'mute', value: false })
  }
  async function startScreen(id, sound, height, fps, rate = 0) {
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
    viewers = state.subscriptions ? 0 : 1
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
      bitrate: rate
        ? rate * 1000
        : height <= 540
          ? 900000
          : height === 720
            ? 2000000
            : fps === 60
              ? 5000000
              : 3500000,
      latencyMode: 'realtime',
    })
    active.get(2).autoRate = !rate
  }
  function congested() {
    const t = active.get(2)
    if (!t) return
    t.forceKey = true
    if (t.autoRate && performance.now() - t.changed > 1800) {
      t.config.bitrate = Math.max(500000, Math.floor(t.config.bitrate * 0.7))
      t.changed = performance.now()
      t.reconfigure = true
    }
  }
  function leaveStream(id) {
    for (const k of [id + '-2', id + '-4']) {
      const d = decoders.get(k)
      if (d && d.state !== 'closed') d.close()
      decoders.delete(k)
      clocks.delete(k)
    }
    const uid = state?.users.find((u) => u.id === id)?.uid
    const key = 'stream:' + uid
    gains.get(key)?.disconnect()
    gains.delete(key)
  }
  function screenAudio(bytes) {
    if (!viewers) return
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
  const stats = new Map()
  let sampledAt = performance.now()
  setInterval(() => {
    const now = performance.now(),
      seconds = (now - sampledAt) / 1000
    const label = document.querySelector('.streamMixer .stats')
    if (label) {
      const { frames, bytesReceived } = stats.get(
        Number(label.closest('[data-user]').dataset.user),
      ) || { frames: 0, bytesReceived: 0 }
      label.textContent =
        Math.round(frames / seconds) +
        ' fps · ' +
        ((bytesReceived * 8) / seconds / 1000000).toFixed(2) +
        ' Mbps · ' +
        $('ping').textContent
    }
    stats.clear()
    sampledAt = now
  }, 1000)
  function receive(packet) {
    if (packet.byteLength < 6) return
    const kind = packet[0],
      id = new DataView(packet.buffer, packet.byteOffset).getUint32(1)
    const user = state?.users.find((u) => u.id === id && u.room === me()?.room)
    if (!user || (kind !== 1 && (!watching.has(id) || !user.live))) return
    if (kind !== 1) {
      if (!stats.has(id)) stats.set(id, { frames: 0, bytesReceived: 0 })
      stats.get(id).bytesReceived += packet.byteLength
    }
    const visual = kind === 2 || kind === 3,
      k = id + '-' + (visual ? 2 : kind)
    if (visual && (!$('screen' + id) || !user.live)) return
    let d = decoders.get(k)
    if (visual && d?.decodeQueueSize > 4) {
      d.close()
      decoders.delete(k)
      d = null
    }
    if (!d) {
      if (kind === 2) return
      d = new (visual ? VideoDecoder : AudioDecoder)({
        error: () => {
          if (decoders.get(k) === d) decoders.delete(k)
        },
        output: (f) => {
          try {
            if (decoders.get(k) !== d) return
            if (visual) {
              const c = $('screen' + id)
              if (!c) return
              if (c.width !== f.displayWidth || c.height !== f.displayHeight) {
                c.width = f.displayWidth
                c.height = f.displayHeight
              }
              c.getContext('2d').drawImage(f, 0, 0)
              if (stats.has(id)) stats.get(id).frames++
            } else {
              const b = ctx.createBuffer(f.numberOfChannels, f.numberOfFrames, f.sampleRate)
              for (let i = 0; i < f.numberOfChannels; i++)
                f.copyTo(b.getChannelData(i), { format: 'f32-planar', planeIndex: i })
              const now = ctx.currentTime
              let at = clocks.get(k) || 0
              if (at > now + 0.18) return
              if (at < now) at = now + 0.045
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
    congested,
    audience: (n) => {
      viewers = n
      const t = active.get(2)
      if (t && n) t.forceKey = true
    },
    leaveStream,
    keyframe: () => {
      const t = active.get(2)
      if (t) t.forceKey = true
    },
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

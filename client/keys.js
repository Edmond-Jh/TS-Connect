// Poll only the explicitly bound Windows virtual keys. No keyboard hook.
function keyCode(code) {
  if (/^Key[A-Z]$/.test(code) || /^Digit[0-9]$/.test(code)) return code.at(-1).charCodeAt(0)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return 111 + Number(code.slice(1))
  if (/^Numpad[0-9]$/.test(code)) return 96 + Number(code.at(-1))
  return {
    Space: 32,
    Tab: 9,
    CapsLock: 20,
    Insert: 45,
    Delete: 46,
    Home: 36,
    End: 35,
    PageUp: 33,
    PageDown: 34,
    ShiftLeft: 160,
    ShiftRight: 161,
    ControlLeft: 162,
    ControlRight: 163,
    AltLeft: 164,
    AltRight: 165,
    ArrowLeft: 37,
    ArrowRight: 39,
    ArrowUp: 38,
    ArrowDown: 40,
    Backquote: 192,
    Backslash: 220,
    BracketLeft: 219,
    BracketRight: 221,
    Comma: 188,
    Period: 190,
    Slash: 191,
    Minus: 189,
    Equal: 187,
    Ctrl: 17,
    Shift: 16,
    Alt: 18,
  }[code]
}
if (typeof module !== 'undefined') module.exports = keyCode

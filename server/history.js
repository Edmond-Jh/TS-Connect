const { DatabaseSync } = require('node:sqlite')

// A room is readable only while joined. Private keys always include the authenticated UID.
const thread = (a, b) => [a, b].sort().join(':')
module.exports = function history(dir) {
  const db = new DatabaseSync(dir + '/history.sqlite')
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, topic TEXT NOT NULL, sender TEXT NOT NULL,
      recipient TEXT, name TEXT NOT NULL, peerName TEXT, text TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS messages_topic ON messages(topic,id);
    CREATE INDEX IF NOT EXISTS messages_from ON messages(sender,recipient,id);
    CREATE INDEX IF NOT EXISTS messages_to ON messages(recipient,sender,id);
  `)
  if (
    !db
      .prepare('PRAGMA table_info(messages)')
      .all()
      .some((c) => c.name === 'photo')
  )
    db.exec('ALTER TABLE messages ADD COLUMN photo TEXT')
  const insert = db.prepare(
    'INSERT INTO messages(topic,sender,recipient,name,peerName,text,at,photo) VALUES (?,?,?,?,?,?,?,?)',
  )
  const rows = db.prepare(
    'SELECT id AS seq, name, text, photo, at FROM messages WHERE topic=? AND id<? ORDER BY id DESC LIMIT 81',
  )
  const peers = db.prepare(`SELECT uid,label,MAX(id) AS last FROM (
    SELECT recipient AS uid, peerName AS label,id FROM messages WHERE sender=? AND recipient IS NOT NULL
    UNION ALL SELECT sender AS uid,name AS label,id FROM messages WHERE recipient=?
  ) GROUP BY uid ORDER BY last`)
  return {
    store(m) {
      m.at = Date.now()
      try {
        const result = insert.run(
          m.room || thread(m.from, m.to),
          m.uid || m.from,
          m.to ?? null,
          m.name,
          m.recipient ?? null,
          m.text,
          m.at,
          m.photo ?? null,
        )
        m.seq = result.lastInsertRowid
        return true
      } catch (error) {
        console.error('Message storage failed', error.message)
        return false
      }
    },
    threads(uid) {
      return peers.all(uid, uid)
    },
    page(u, key, before = Number.MAX_SAFE_INTEGER) {
      const topic = key === u.room ? u.room : thread(u.uid, key.slice(3))
      const items = []
      let size = 0,
        more = false
      for (const row of rows.iterate(topic, before)) {
        size += row.photo?.length || 0
        if (items.length >= 80 || size > 900000) {
          more = true
          break
        }
        items.push(row)
      }
      return { t: 'history', key, more, items: items.reverse() }
    },
  }
}

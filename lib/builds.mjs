import path from "node:path";
import { db, one, run, uid } from "./storage.mjs";

export function projectPath(value) {
  if (typeof value !== "string" || value.length > 160 || value.includes("\\") ||
      value.split("/").some(part => !part || part[0] === "." || /[<>:"|?*\x00-\x1f]/.test(part) ||
        /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) {
    throw Error("Choose relative project paths without hidden or reserved names.");
  }
  return value;
}
export function saveProjectFiles(project, files) {
  if (!one("SELECT id FROM projects WHERE id=?", project)) throw Error("Project not found.");
  if (!Array.isArray(files) || !files.length || files.length > 120) throw Error("Select 1–120 project files.");
  const seen = new Set();
  for (const f of files) {
    const name = projectPath(f.path).toLowerCase();
    if (seen.has(name) || typeof f.content !== "string" || f.content.length > 200000 || f.content.includes("\0"))
      throw Error("Each file needs a unique path and at most 200,000 characters of text.");
    seen.add(name);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const {path: title, content} of files) {
      const existing = one("SELECT id FROM library WHERE project=? AND kind='file' AND title=? COLLATE NOCASE ORDER BY rowid DESC LIMIT 1", project, title);
      if (existing) run("UPDATE library SET body=?,created=? WHERE id=?", content, Date.now(), existing.id);
      else run("INSERT INTO library VALUES (?,?,?,?,?,?)", uid(), project, "file", title, content, Date.now());
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { count: files.length };
}
export const previewTypes = {
  ".htm":"text/html", ".html":"text/html", ".js":"text/javascript", ".mjs":"text/javascript",
  ".css":"text/css", ".json":"application/json", ".txt":"text/plain", ".svg":"image/svg+xml",
};
export function previewType(file) {
  return previewTypes[path.extname(file).toLowerCase()] || "text/plain";
}
// ZIP stored entries. Small text artifacts need no compressor or temporary workspace.
const crcTable = Array.from({length:256}, (_,n) => {
  for (let bit=0;bit<8;bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n >>> 0;
});
export function zipFiles(files) {
  const local = [], directory = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(projectPath(file.path)), data = Buffer.from(file.content);
    let crc = 0xffffffff;
    for (const b of data) crc = crcTable[(crc ^ b) & 255] ^ (crc >>> 8);
    crc = (~crc) >>> 0;
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50); entry.writeUInt16LE(20,4);
    entry.writeUInt16LE(0x800,6); entry.writeUInt16LE(33,12);
    entry.writeUInt32LE(crc,14); entry.writeUInt32LE(data.length,18); entry.writeUInt32LE(data.length,22); entry.writeUInt16LE(name.length,26);
    local.push(entry,name,data);
    const index = Buffer.alloc(46);
    index.writeUInt32LE(0x02014b50); index.writeUInt16LE(20,4);
    entry.copy(index,6,4,28); index.writeUInt32LE(offset,42);
    directory.push(index,name);
    offset += entry.length + name.length + data.length;
  }
  const central = Buffer.concat(directory), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length,8); end.writeUInt16LE(files.length,10);
  end.writeUInt32LE(central.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,central,end]);
}

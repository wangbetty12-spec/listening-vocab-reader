const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

let cachedUnits;

function loadUnits() {
  if (cachedUnits) return cachedUnits;
  const filename = path.join(process.cwd(), "units-data.js");
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(filename, "utf8"), sandbox, { filename });
  const units = sandbox.window.VOCAB_UNITS;
  if (!Array.isArray(units)) throw new Error("Vocabulary data is unavailable");
  cachedUnits = units;
  return units;
}

function getWords(unitNumbers) {
  const allowed = new Set((unitNumbers || []).map(Number));
  return loadUnits()
    .filter((unit) => allowed.has(Number(unit.unit)))
    .flatMap((unit) => unit.words.map((word) => ({
      id: "unit-" + unit.unit + "-word-" + String(word.no).padStart(2, "0"),
      unit: Number(unit.unit),
      unitTitle: unit.title || "Unit " + unit.unit,
      no: String(word.no),
      word: String(word.word || "").trim(),
      phonetic: String(word.phonetic || "").trim(),
      meaning: String(word.meaning || "").trim(),
      example: String(word.example || "").trim(),
      translation: String(word.translation || "").trim(),
      audioUrl: word.audio || "audio/unit-" + String(unit.unit).padStart(2, "0") + "/" + word.no + "-" + String(word.word || "").replace(/[^A-Za-z0-9-]/g, "") + ".mp3"
    })))
    .filter((word) => word.word && word.meaning);
}

module.exports = { getWords, loadUnits };

import assert from "node:assert/strict";
import test from "node:test";
import { nextSettingsDraft } from "../src/lib/settings-draft.ts";

// Mock settings only: no storage, provider requests or credentials.
function mockSettings(locale) {
  return {
    locale,
    aiProvider: "none",
    ollama: { url: "http://localhost:11434", model: "mock" },
    openai: { apiKey: "", model: "mock" },
  };
}

// Simulates the modal staying mounted: open, edit the draft, close
// without saving, then reopen. Both close controls (the header X and
// the Close button) only call onClose, so neither saves.
function closeWithoutSavingAndReopen(saved, editedDraft) {
  let draft = nextSettingsDraft(false, true, saved, editedDraft);
  draft = editedDraft;
  draft = nextSettingsDraft(true, false, saved, draft);
  return nextSettingsDraft(false, true, saved, draft);
}

for (const closeControl of ["header X", "Close button"]) {
  test(`discarded locale switch is gone on reopen (${closeControl})`, () => {
    const savedZh = mockSettings("zh");
    assert.equal(
      closeWithoutSavingAndReopen(savedZh, mockSettings("en")).locale,
      "zh",
    );
    const savedEn = mockSettings("en");
    assert.equal(
      closeWithoutSavingAndReopen(savedEn, mockSettings("zh")).locale,
      "en",
    );
  });
}

test("a saved locale remains selected on reopening", () => {
  const saved = mockSettings("en");
  assert.equal(closeWithoutSavingAndReopen(saved, saved).locale, "en");
});

test("closing without edits leaves the draft unchanged", () => {
  const saved = mockSettings("zh");
  assert.equal(closeWithoutSavingAndReopen(saved, saved), saved);
});

test("edits while open are not clobbered", () => {
  const saved = mockSettings("zh");
  const draft = mockSettings("en");
  assert.equal(nextSettingsDraft(true, true, saved, draft), draft);
});

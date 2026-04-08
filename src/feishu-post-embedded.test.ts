import test from "node:test";
import assert from "node:assert/strict";
import { parsePostEmbeddedImageKeys } from "./feishu-bot.js";

test("parsePostEmbeddedImageKeys: zh_cn with one img", () => {
  const raw = JSON.stringify({
    zh_cn: {
      title: "hi",
      content: [
        [{ tag: "text", text: "see " }],
        [{ tag: "img", image_key: "img-key-abc" }],
      ],
    },
  });
  const keys = parsePostEmbeddedImageKeys(raw);
  assert.deepEqual(keys, ["img-key-abc"]);
});

test("parsePostEmbeddedImageKeys: dedupes same image_key", () => {
  const raw = JSON.stringify({
    zh_cn: {
      content: [
        [
          { tag: "img", image_key: "dup" },
          { tag: "img", image_key: "dup" },
        ],
      ],
    },
  });
  assert.deepEqual(parsePostEmbeddedImageKeys(raw), ["dup"]);
});

test("parsePostEmbeddedImageKeys: flat content array (clawdbot-style)", () => {
  const raw = JSON.stringify({
    title: "t",
    content: [
      [{ tag: "img", image_key: "flat-1" }],
      [{ tag: "text", text: "x" }],
    ],
  });
  assert.deepEqual(parsePostEmbeddedImageKeys(raw), ["flat-1"]);
});

test("parsePostEmbeddedImageKeys: invalid json returns []", () => {
  assert.deepEqual(parsePostEmbeddedImageKeys("not json"), []);
});

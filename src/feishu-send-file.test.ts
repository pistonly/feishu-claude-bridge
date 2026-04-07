import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  feishuImFileTypeForPath,
  stripFeishuSendFileDirectives,
} from "./feishu-send-file.js";

describe("stripFeishuSendFileDirectives", () => {
  it("removes directive lines and collects paths", () => {
    const { cleaned, rawPaths } = stripFeishuSendFileDirectives(
      "hello\nFEISHU_SEND_FILE: ./a.pdf\nworld",
    );
    assert.equal(cleaned, "hello\nworld");
    assert.deepEqual(rawPaths, ["./a.pdf"]);
  });

  it("trims path on line", () => {
    const { rawPaths } = stripFeishuSendFileDirectives(
      "FEISHU_SEND_FILE:   /tmp/x.zip  ",
    );
    assert.deepEqual(rawPaths, ["/tmp/x.zip"]);
  });
});

describe("feishuImFileTypeForPath", () => {
  it("maps common extensions", () => {
    assert.equal(feishuImFileTypeForPath("/a/b.pdf"), "pdf");
    assert.equal(feishuImFileTypeForPath("c.xlsx"), "xls");
    assert.equal(feishuImFileTypeForPath("d.bin"), "stream");
  });
});

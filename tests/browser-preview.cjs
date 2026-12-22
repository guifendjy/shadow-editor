const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright"),
  assert = require("node:assert/strict");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const p = await b.newPage({ viewport: { width: 1380, height: 900 } });
    p.setDefaultTimeout(12000);
    p.on("pageerror", (e) => console.log("error", e.message));
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 180));
    });
    await p.goto(
      process.env.SHADOW_TEST_URL || "http://127.0.0.1:4287/shadow-editor/",
    );
    const click = (name) =>
      p.getByRole("button", { name, exact: true }).click();
    await click("Vite + JavaScript");
    await p.waitForFunction(
      () =>
        document.querySelector(".install-state")?.textContent.includes("ready"),
      null,
      { timeout: 60000 },
    );
    let run = async (cmd) => {
      await p.locator(".xterm-screen:visible").click();
      await p.keyboard.type(cmd);
      await p.keyboard.press("Enter");
      await p.waitForTimeout(700);
    };
    await run("npm run dev");
    const addr = p.locator("#preview-address");
    await addr.waitFor({ timeout: 30000 });
    await p.frameLocator("#preview-iframe").getByText("Hello from Shadow Code!").waitFor({timeout:30000});
    console.log(
      "server",
      await addr.inputValue(),
      await p
        .frameLocator("#preview-iframe")
        .locator("body")
        .innerText()
        .then((s) => s.slice(0, 80)),
    );
    if (process.env.SHADOW_SCREENSHOTS)
      await p.screenshot({
        path: process.env.SHADOW_SCREENSHOTS + "/sc-layout.png",
      });
    for (let sel of [".grip-explorer", ".grip-preview", ".grip-terminal"]) {
      const g = p.locator(sel),
        box = await g.boundingBox(),
        parent = g.locator(".."),
        size = sel.includes("terminal") ? "height" : "width";
      let before = (await parent.boundingBox())[size];
      await p.mouse.move(box.x + 3, box.y + 3);
      await p.mouse.down();
      await p.mouse.move(box.x + 35, box.y + 35, { steps: 5 });
      await p.mouse.up();
      console.log(sel, before, (await parent.boundingBox())[size]);
      assert.notEqual((await parent.boundingBox())[size], before);
    }
    await click("Expand preview");
    assert(!(await p.locator(".terminal-panel").isVisible()));
    await click("Restore split view");
    assert(await p.locator(".terminal-panel").isVisible());
    const f = p.frameLocator("#preview-iframe").locator("body");
    await f.evaluate((el) => {
      const a = document.createElement("a");
      a.href = "/linked";
      a.textContent = "test link";
      el.prepend(a);
    });
    await p.frameLocator("#preview-iframe").getByText("test link").click();
    await p.waitForTimeout(1400);
    console.log("linked", await addr.inputValue());
    assert((await addr.inputValue()).endsWith("/linked"));
    await addr.fill("/manual");
    await addr.press("Enter");
    await p.waitForTimeout(900);
    console.log(
      "typed",
      await addr.inputValue(),
      await p.locator("#preview-iframe").getAttribute("src"),
    );
    await click("Back");
    await p.waitForTimeout(900);
    assert((await addr.inputValue()).endsWith("/linked"));
    await click("Forward");
    await p.waitForTimeout(900);
    assert((await addr.inputValue()).endsWith("/manual"));
    await click("Refresh Preview");
    await f.waitFor();
    await p.setViewportSize({ width: 320, height: 680 });
    await p.waitForTimeout(350);
    assert.equal(await p.locator(".expand-preview").isVisible(), false);
    assert(
      await p
        .locator(".preview-tools")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    assert(
      await p
        .locator("header")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    assert.equal(await p.locator('[aria-label="publish project"]').count(), 0);
    await click("Minimize preview");
    assert(!(await addr.isVisible()));
    console.log("PASS");
  } finally {
    await b.close();
  }
})();

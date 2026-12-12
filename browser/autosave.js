// With npm run dev running, use a fresh playwright-cli session:
// playwright-cli open --mobile
// playwright-cli run-code --filename browser/autosave.js
// playwright-cli close
async (page) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await page.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key !== 'little-clip-factory:save') return write.call(this, key, value);
      Storage.prototype.setItem = write;
      throw new DOMException('Full', 'QuotaExceededError');
    };
  });
  await page.goto('http://127.0.0.1:4174/?lang=cs&motion=off');
  const make = page.locator('#make-clip');
  const note = page.locator('#storage-note');
  await make.click();
  const funds = await page.locator('#stat-funds').textContent();
  const before = await make.boundingBox();
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
  await page.mouse.down();
  await page.clock.runFor(2000);
  await note.waitFor({ state: 'visible' });
  await page.mouse.up();
  if (!await note.evaluate(el => el.textContent && !!el.closest('[role="status"]'))) {
    throw new Error('The warning needs a live status message.');
  }

  // Keep the tap aimed at the lower edge of Make while the retry clears the notice.
  const { x, y, width, height } = await make.boundingBox();
  await page.keyboard.down('Space');
  await page.clock.runFor(2000);
  await note.waitFor({ state: 'hidden' });
  await page.keyboard.up('Space');
  await page.touchscreen.tap(x + width / 2, y + height - 4);
  if (await page.locator('#stat-inventory').textContent() !== '4' ||
      await page.locator('#stat-funds').textContent() !== funds) {
    throw new Error('Expected the click, held mouse, Space and tap to each make one clip without selling.');
  }
  if (before.x !== x || before.y !== y) throw new Error('The save warning moved Make.');
}

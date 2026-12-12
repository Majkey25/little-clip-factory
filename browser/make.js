// With npm run dev running:
// playwright-cli open --mobile
// playwright-cli run-code --filename browser/make.js
// playwright-cli close
async (page) => {
  const browser = page.context().browser();
  const screens = [
    ['cs', 320, 568, false, 26],
    ['cs', 320, 568], ['cs', 390, 844], ['en', 390, 844], ['cs', 240, 480],
    ['en', 280, 640], ['cs', 294, 568], ['en', 567, 850],
    ['en', 280, 640, true],
  ];
  for (const [lang, width, height, buyWireFirst, fontSize] of screens) {
    const game = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    try {
      await game.goto(`http://127.0.0.1:4174/?lang=${lang}&motion=off`);
      if (fontSize) await game.addStyleTag({ content: `:root { font-size: ${fontSize}px; }` });
      if (buyWireFirst) await game.locator('#buy-wire').click();
      const make = game.locator('#make-clip:enabled:not(:active)');
      await make.scrollIntoViewIfNeeded();
      const guide = game.locator('#guide-text');
      const first = await guide.innerText();
      const funds = await game.locator('#stat-funds').innerText();
      const { x, y, width: w, height: h } = await make.boundingBox();

      // Reusing the first tap's coordinates catches misses and accidental wire purchases.
      for (let i = 0; i < 3; i++) await game.touchscreen.tap(x + w / 2, y + 4);
      for (let i = 0; i < 7; i++) await game.touchscreen.tap(x + w / 2, y + h - 4);
      if (await game.locator('#stat-inventory').innerText() !== '10' ||
          await game.locator('#stat-funds').innerText() !== funds) {
        throw new Error(`${lang} ${width}px: expected ten clips without buying wire or selling.`);
      }
      if (!await guide.isVisible() || await guide.innerText() === first) {
        throw new Error(`${lang} ${width}px: missing the next instruction.`);
      }

      // Wait for the pressed state to release before comparing the resting positions.
      const after = await make.boundingBox();
      if (after.x !== x || after.y !== y || after.width !== w || after.height !== h) {
        throw new Error(`${lang} ${width}px: Make moved from (${x}, ${y}) to (${after.x}, ${after.y}) or changed size.`);
      }

      await game.locator('#buy-wire').focus();
      await game.keyboard.press('Tab');
      await game.keyboard.press('Space');
      await game.keyboard.press('Enter');
      if (!await make.evaluate(el => el.matches(':focus-visible')) ||
          await game.locator('#stat-inventory').innerText() !== '12') {
        throw new Error(`${lang} ${width}px: Make lost focus or missed a key press.`);
      }

      const clear = await make.evaluate(button => {
        const style = getComputedStyle(button);
        const ring = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
        const box = button.getBoundingClientRect();
        const range = document.createRange();
        return [...button.closest('.station').querySelectorAll('dt, dd')].every(metric => {
          range.selectNodeContents(metric);
          const text = range.getBoundingClientRect();
          return text.right <= box.left - ring || text.bottom <= box.top - ring;
        });
      });
      if (!clear) throw new Error(`${lang} ${width}px: Make's focus ring covers a counter.`);
    } finally {
      await game.close();
    }
  }
}

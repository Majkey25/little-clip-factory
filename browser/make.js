// With npm run dev running:
// playwright-cli open --mobile
// playwright-cli run-code --filename browser/make.js
// playwright-cli close
async (page) => {
  const browser = page.context().browser();
  const workshop = { phase: 1, stock: 149, wire: 1, buyWireFirst: true };
  const screens = [
    ['en', 390, 844, workshop], ['cs', 320, 568, workshop],
    ['cs', 390, 844, { ...workshop, scene: true }],
    ['cs', 240, 480, { fontSize: 32 }],
    ['cs', 240, 480, { fontSize: 23 }], ['en', 240, 480, { fontSize: 23 }],
    ['cs', 320, 568, { fontSize: 26 }],
    ['cs', 320, 568], ['cs', 390, 844], ['en', 390, 844], ['cs', 240, 480],
    ['en', 280, 640], ['cs', 294, 568], ['en', 567, 850],
    ['en', 280, 640, { buyWireFirst: true }],
    ['cs', 320, 568, { stock: 999.5 }], ['en', 240, 480, { fontSize: 26, stock: 999.5 }],
    ['en', 880, 900, { fontSize: 26, stock: 999.5 }], ['cs', 881, 900, { fontSize: 26, stock: 999.5 }],
    ['en', 390, 844, { stock: 3_999 }],
    ['en', 390, 844, { stock: 4_001, wire: 1_000_000_000 }],
    ['cs', 390, 844, { stock: 99_999_999_999.5 }],
  ];
  for (const [lang, width, height, options = {}] of screens) {
    const { buyWireFirst, fontSize, stock = 0, wire, phase = stock ? 3 : 1 } = options;
    const game = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
    try {
      await game.goto(`http://127.0.0.1:4174/?lang=${lang}&motion=off`);
      if (stock) {
        // Reload writes this isolated page's fresh save before the next game starts.
        await game.locator('#session-active').waitFor();
        await game.addInitScript(({ stock, wire, phase }) => {
          const key = 'little-clip-factory:save';
          const save = JSON.parse(localStorage.getItem(key));
          save.phase = phase;
          save.upgrades.drones = phase === 3;
          save.clips = stock;
          save.inventory = stock;
          save.wire = wire ?? save.wire;
          localStorage.setItem(key, JSON.stringify(save));
        }, { stock, wire, phase });
        await game.reload();
      }
      if (fontSize) {
        await game.addStyleTag({ content: `:root { font-size: ${fontSize}px; }` });
        const skip = game.locator('.skip-link');
        if (await skip.evaluate(el => el.getBoundingClientRect().bottom > 0)) {
          throw new Error('The wrapped skip link covers the header before focus.');
        }
        await game.keyboard.press('Tab');
        if (!await skip.evaluate(el => el.matches(':focus-visible') && el.getBoundingClientRect().top >= 0)) {
          throw new Error('The skip link must be visible on keyboard focus.');
        }
      }
      if (buyWireFirst) await game.locator('#buy-wire').click();
      const make = game.locator('#make-clip:enabled:not(:active)');
      const target = options.scene ? game.locator('#scene-make:enabled:not(:active)') : make;
      await target.scrollIntoViewIfNeeded();
      const overflow = await game.evaluate(() => {
        const root = document.documentElement;
        return root.scrollWidth - root.clientWidth;
      });
      if (overflow > 0) throw new Error(`${lang} ${width}px: board overflows by ${overflow}px.`);
      const counts = new Intl.NumberFormat(lang);
      const guide = game.locator('#guide-text');
      const first = await guide.innerText();
      const funds = await game.locator('#stat-funds').innerText();
      const { x, y, width: w, height: h } = await target.boundingBox();

      // Reusing the first tap's coordinates catches misses and accidental wire purchases.
      for (let i = 0; i < 3; i++) await game.touchscreen.tap(x + w / 2, y + 4);
      for (let i = 0; i < 7; i++) await game.touchscreen.tap(x + w / 2, y + h - 4);
      if (await game.locator('#stat-inventory').innerText() !== counts.format(stock + 10) ||
          await game.locator('#stat-funds').innerText() !== funds) {
        throw new Error(`${lang} ${width}px: expected ten more clips without buying wire or selling.`);
      }
      if (!await guide.isVisible() || (!stock && await guide.innerText() === first)) {
        throw new Error(`${lang} ${width}px: missing the next instruction.`);
      }

      // Wait for the pressed state to release before comparing the resting positions.
      const after = await target.boundingBox();
      // Scrolling at the phase change rounds to the nearest pixel.
      const tolerance = phase === 1 && stock > 0 ? 0.5 : 0;
      if (after.x !== x || Math.abs(after.y - y) > tolerance || after.width !== w || after.height !== h) {
        throw new Error(`${lang} ${width}px: Make moved from (${x}, ${y}) to (${after.x}, ${after.y}) or changed size.`);
      }

      await game.locator('#buy-wire').focus();
      await game.keyboard.press('Tab');
      await game.keyboard.press('Space');
      await game.keyboard.press('Enter');
      if (!await make.evaluate(el => el.matches(':focus-visible')) ||
          await game.locator('#stat-inventory').innerText() !== counts.format(stock + 12)) {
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

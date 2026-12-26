// With npm run dev running, use a fresh playwright-cli session:
// playwright-cli open
// playwright-cli run-code --filename browser/progress.js
// playwright-cli close
async (page) => {
  await page.goto('http://127.0.0.1:4174/?lang=en&motion=off');
  await page.locator('#make-clip:enabled').waitFor();
  // Inject an isolated save just before the world phase. Preserve the existing schema.
  await page.addInitScript(() => {
    const key = 'little-clip-factory:save';
    const game = JSON.parse(localStorage.getItem(key));
    if (!game || sessionStorage.getItem('prepared')) return;
    Object.assign(game, { phase: 2, clips: 3999, funds: 90, running: false });
    localStorage.setItem(key, JSON.stringify(game));
    sessionStorage.setItem('prepared', '1');
  });
  await page.reload();
  await page.locator('[aria-describedby="research-note-drones"]').click();
  await page.locator('#research-title:focus').waitFor();
  await page.locator('#world').waitFor();
  // New milestones stay marked until the player opens the insight.
  await page.locator('#insight.fresh summary').click();
  await page.locator('#insight[open]:not(.fresh)').waitFor();
  await page.locator('input[value="protect"]').check();
  await page.locator('#make-clip').click();
  await page.locator('#ending-title:focus').waitFor();
  if (await page.locator('#make-clip').isEnabled()) throw new Error('Production continued after the safe ending.');
  await page.locator('#ending [data-action="reset"]').click();
  await page.locator('#reset-dialog [value="cancel"]:focus').click();
  await page.locator('#ending [data-action="reset"]').click();
  await page.locator('#reset-confirm').click();
  await page.locator('#make-clip:focus').waitFor();
  await page.reload();
  await page.locator('#make-clip:enabled').waitFor();
  if ((await page.locator('#stat-clips').textContent()) !== '0' || (await page.locator('#ending').isVisible())) {
    throw new Error('Reset did not persist across reload.');
  }
};

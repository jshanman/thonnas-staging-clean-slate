import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from './fixtures/app-shell';

type ExampleUiEntry = {
  id: string;
  label: string;
  landingPath: string;
  priority?: number;
};

function loadExpectedEntries(): ExampleUiEntry[] {
  const modulesRoot = join(__dirname, '..', 'src', 'app', 'modules');

  return readdirSync(modulesRoot)
    .filter((name) => name.startsWith('tm-'))
    .map((name) => {
      const manifest = JSON.parse(readFileSync(join(modulesRoot, name, 'thonnas-package.json'), 'utf8'));
      return manifest.thonnas?.example_ui as ExampleUiEntry | undefined;
    })
    .filter((entry): entry is ExampleUiEntry => Boolean(entry))
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || a.id.localeCompare(b.id));
}

test.describe('Example UI launcher smoke', () => {
  test('renders and navigates each installed module card', async ({ page }) => {
    const expectedEntries = loadExpectedEntries();

    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Thonnas Example UI' })).toBeVisible();
    await expect(page.locator('[data-entry-id]')).toHaveCount(expectedEntries.length);

    const observedIds = await page.locator('[data-entry-id]').evaluateAll((elements) =>
      elements.map((element) => element.getAttribute('data-entry-id'))
    );
    expect(observedIds).toEqual(expectedEntries.map((entry) => entry.id));

    for (const entry of expectedEntries) {
      await page.goto('/');
      await page.locator(`[data-entry-id="${entry.id}"]`).click();
      await expect(page).toHaveURL(new RegExp(`${entry.landingPath.replace('/', '\\/')}(\\?.*)?$`));
    }
  });
});


import { test, expect } from '@playwright/test';

test.describe('Cancionero smoke tests', () => {
  test('carga el catálogo sin errores de consola críticos', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('./');
    await expect(page.locator('h1').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Álbumes|Albums/i }).first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test('el selector de idioma cambia entre ES y EN', async ({ page }) => {
    await page.goto('./');
    const toggle = page.getByRole('button', { name: /Cambiar idioma|Switch language/i });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(page.getByRole('button', { name: /Albums/i }).first()).toBeVisible();
    await toggle.click();
    await expect(page.getByRole('button', { name: /Álbumes/i }).first()).toBeVisible();
  });

  test('permite abrir el modal de Repertorio offline desde el pie de página', async ({ page }) => {
    await page.goto('./');
    const offlineBtn = page.getByRole('button', { name: /repertorio sin conexión|offline/i });
    await expect(offlineBtn).toBeVisible();
    await offlineBtn.click();
    await expect(page.getByRole('dialog')).toBeVisible();
  });

  test('navega a Álbumes y a Repertorio correctamente', async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: /Álbumes|Albums/i }).first().click();
    await expect(page).toHaveURL(/albumes/);

    await page.getByRole('button', { name: /Cancionero PDF \(Atril\)|Atril/i }).click();
    await expect(page).toHaveURL(/cancionero-atril/);
  });
});

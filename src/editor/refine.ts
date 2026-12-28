// "Raster verfeinern" of the Karte panel: one row with the grid of the open world and a button that refines it to the
// fine grid (2880 × 1440, GRID_ROWS.fine) after a question. The world is replaced in memory and unsaved afterwards
// (store.refine); the file changes only on "Speichern".
// Contract: DOM only; refresh() after the world was replaced or its planet's radius changed. The button is hidden when
// no whole factor leads to the fine grid (it is already fine, or an odd size) and disabled for a read-only world.
// Test hooks: data-edit="refine" on the button, data-edit="grid" on the text.
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { GRID_ROWS } from '../io/documents';
import { refineFactor } from '../map';
import { cellDegText, cellKmText } from '../ui/cell-size';
import { store } from '../ui/store';
import { el } from '../ui/views/common';

export function buildRefineRow(host: HTMLElement): { refresh(): void } {
  const row = el('div', 'controls-row');
  const text = el('label');
  text.dataset.edit = 'grid';
  const button = el('button', undefined, t('Raster verfeinern'));
  button.dataset.edit = 'refine';
  button.title = t('Teilt jede Zelle der Karte in kleinere, für Länder und Inseln unter etwa 150 km. Fragt vorher nach.');
  row.append(text, button);
  host.append(row);

  button.addEventListener('click', () => {
    const h = store.world.height, fine = GRID_ROWS.fine, r = store.params.planet.radiusRE;
    if (store.readOnly || !refineFactor(h, fine)) return;
    const question = t('Die Karte von {w0} × {h0} auf {w1} × {h1} Zellen verfeinern (etwa {k1} statt {k0} km je Zelle)?\n\nKüsten und Grenzen behalten ihre Form, nur in kleineren Schritten; neue Einzelheiten entstehen erst, wenn du malst. Die Höhen werden dabei geglättet: Gipfel und vor allem kleine Inseln werden flacher, ihre Ufer liegen dann knapp über dem Meer. Länder, Meeresspiegel und Werte bleiben, das Klima wird neu gerechnet. „Rückgängig“ reicht danach nicht mehr vor das Verfeinern zurück, und die Weltdatei wird größer. Die gespeicherte Datei ändert sich erst mit „Speichern“.', {
      w0: fmtNum(2 * h, 0), h0: fmtNum(h, 0), w1: fmtNum(2 * fine, 0), h1: fmtNum(fine, 0), k0: cellKmText(h, r), k1: cellKmText(fine, r),
    });
    if (window.confirm(question)) store.refine(fine);
  });

  return {
    refresh(): void {
      const h = store.world.height;
      text.textContent = t('Raster {w} × {h}: {d}° oder etwa {km} km je Zelle', { w: fmtNum(2 * h, 0), h: fmtNum(h, 0), d: cellDegText(h), km: cellKmText(h, store.params.planet.radiusRE) });
      button.style.display = refineFactor(h, GRID_ROWS.fine) ? '' : 'none';
      button.disabled = store.readOnly;
    },
  };
}

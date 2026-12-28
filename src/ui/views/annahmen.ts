// Liste aller Annahmen und der Eichung.
import { t } from '../../i18n/t';
import { MODEL_DEFAULTS } from '../../model/params';
import { assumptions } from '../assumptions';
import { de } from '../charts';
import { overridesCard } from '../docbar';
import { card, el } from './common';
import { moistureCard } from './feuchte';
import { stationsCard } from './stationen';


export function renderAnnahmen(root: HTMLElement): void {
  const c = card(t('Annahmen'), t('Die Annahmen dieses Werkzeugs. In der Parameterleiste tragen frei wählbare Werte die Marke „Annahme“.'));
  const table = el('table', 'data');
  const tb = el('tbody');
  for (const a of assumptions()) {
    const tr = el('tr');
    const name = el('td', undefined, a.topic);
    name.style.whiteSpace = 'nowrap';
    name.style.fontWeight = '600';
    tr.append(name, el('td', undefined, [a.text, a.limit].filter(Boolean).join(' ')));
    tb.append(tr);
  }
  table.append(tb);
  c.append(table);
  root.append(c);

  const e = card(t('Erd-Eichung'), t('Geeicht mit Nelder-Mead gegen die Zielwerte in config/calibration-targets.json (npm run -s calibrate): die neun Ziele des Auftrags und Zonenmittel über Land für Januar und Juli aus CRU CL 2.0 (New et al. 2002), auf Meereshöhe umgerechnet. Geprüft durch tests/eichung.test.ts. Startwerte des Auftrags in Klammern.'));
  const m = MODEL_DEFAULTS;
  const rows: [string, string, string][] = [
    ['D', de(m.D, 3), t('(0,55) W/(m²·K)')],
    [t('d₂ (Breitenform von D)'), de(m.DP2, 2), t('(–) Annahme')],
    [t('Grundalbedo a₀'), de(m.albedoBase, 3), t('(0,30)')],
    ['a₂', de(m.albedoP2, 3), t('(0,09)')],
    [t('Meereis-Albedo'), de(m.albedoIce, 2), t('(0,62)')],
    [t('Schnee-Albedo Land'), de(m.albedoSnow, 2), t('(0,62)')],
    [t('Schnee-Schwelle'), `${de(m.snowTempC, 1)} °C`, '(−10 °C)'],
    [t('C Land'), de(m.cLand, 2), t('(0,3) W·a/(m²·K)')],
    ['ν zonal', de(m.nu, 2), '(3) W/(m²·K)'],
    [t('ν Küste'), de(m.nuCoast, 1), '(8)'],
    [t('Schmales Land: Exponent q'), de(m.nuLandExp, 2), t('(–) Annahme')],
    [t('ν Binnenland'), de(m.nuInland, 2), t('(0,8), gilt bei etwa 35° Breite')],
    [t('Breitenform ν Binnenland b₂'), de(m.nuInlandP2, 2), t('(–) Annahme')],
    [t('Konvektionsfaktor'), de(m.convectiveCoupling, 2), t('(–) Annahme')],
    [t('Ozeanwärme unter Eis'), `${de(m.oceanHeatFlux, 1)} W/m²`, '(–)'],
    [t('A, B, C Meer'), `${de(m.A, 1)}, ${de(m.B, 2)}, ${de(m.cOcean, 1)}`, t('wie im Auftrag')],
  ];
  const t2 = el('table', 'data');
  const head = el('tr');
  for (const h of [t('Größe'), t('geeicht'), t('Start / Einheit')]) head.append(el('th', undefined, h));
  const thead = el('thead');
  thead.append(head);
  t2.append(thead);
  const tb2 = el('tbody');
  for (const [k, v, s] of rows) {
    const tr = el('tr');
    tr.append(el('td', undefined, k), el('td', 'num', v), el('td', 'note', s));
    tb2.append(tr);
  }
  t2.append(tb2);
  e.append(t2);
  e.append(
    el(
      'p',
      'note',
      t('Ergebnis der Erde: Äquator 27,9 °C, 45° N 12,1 °C, 60° N 0,2 °C, Nordpol-Meer −18,2 °C, Binnenland 62° N −30,5 / +19,8 °C, Küste 50° N 2,4 / 16,1 °C, global 15,8 °C (auf Meereshöhe; beobachtet etwa 15,5 °C). Fünf der neun Ziele des Auftrags liegen nahe an ihrer Grenze. Von den 32 neuen Zielen über Land sind 15 verfehlt: Die Landsäule ist im Sommer der Subtropen (15–35°) 3 bis 6 K zu kalt, im Sommer der Südhalbkugel 3 bis 4 K. Für Welten nahe an einer Kippschwelle (etwa mit dichtem Ring) ergeben mehrere fast gleich gute Eichungen deutlich verschiedene Temperaturen. Solche absoluten Werte sind daher unsicherer als die Erd-Werte; Vergleiche (Ring an/aus, Transmission) sind belastbarer.'),
    ),
  );
  root.append(e);
  root.append(stationsCard());
  root.append(moistureCard());
  root.append(overridesCard());
}

// Stepper of the creation flow (docs/milestones/M17.md): one row above the tabs that leads through the existing views:
// Start, 1 Konstellation (Orrery, sidebar group "Hauptsonne"), 2 Karte, 3 Länder (the region table of the Karte tab),
// 4 Klima. Beside the steps stands one line of guidance for the current step, with the numbers that matter there.
// Contract: DOM only; it owns no state but which half of the Karte tab is meant (step 2 or 3). The current step
// follows from the open tab; on the tabs outside the flow no step is current. It never starts a model run by itself:
// step 4 offers a button when the climate does not belong to the map (none while a run is under way).
// Test hooks: data-step="0".."4" (aria-current="step" on the current one), data-step-go="back|next",
// data-step-hint (the guidance), data-step-run (the button of step 4).
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';
import { deriveConstellation } from '../model/constellation';
import { openGroup, refreshAll } from './sidebar';
import { store } from './store';
import { el } from './views/common';

export type Step = 0 | 1 | 2 | 3 | 4;
const TAB_OF: Record<Step, string> = { 0: 'start', 1: 'orrery', 2: 'karte', 3: 'karte', 4: 'klima' };

export interface Stepper {
  /** Opens the view of a step. */
  go(step: Step): void;
  /** The user picked a tab in the tab bar (not a step). */
  tabPicked(): void;
  /** The Karte tab has finished mounting. */
  karteMounted(): void;
  refresh(): void;
}

export function mountStepper(host: HTMLElement, show: (tab: string) => void): Stepper {
  let regions = false;
  /** The Karte tab was opened as a step: scroll to what the step is about once it is mounted. */
  let arrive = false;
  const names: Record<Step, string> = { 0: t('Start'), 1: t('Konstellation'), 2: t('Karte'), 3: t('Länder'), 4: t('Klima') };
  const steps = ([0, 1, 2, 3, 4] as const).map((s) => {
    const b = el('button');
    b.dataset.step = String(s);
    if (s) b.append(el('span', 'num', String(s)));
    b.append(names[s]);
    b.addEventListener('click', () => go(s));
    return b;
  });
  const hint = el('span', 'hint');
  hint.dataset.stepHint = '';
  const run = el('button', undefined, t('Klima aus der Karte rechnen'));
  run.dataset.stepRun = '';
  run.title = t('Rechnet das Klima aus der Karte: Es zählt der Landanteil je 2°-Breitenband; Becken unter dem Meeresspiegel gelten als Ozean. Danach folgt der Abstand zur Schneeball-Schwelle.');
  run.addEventListener('click', () => {
    store.recomputeFromMap();
    refreshAll(); // the land-mode choice in the sidebar may have changed
  });
  const back = el('button', undefined, t('Zurück'));
  back.dataset.stepGo = 'back';
  back.addEventListener('click', () => go(((current() ?? 1) - 1) as Step));
  const next = el('button', 'primary', t('Weiter'));
  next.dataset.stepGo = 'next';
  next.addEventListener('click', () => go(((current() ?? 0) + 1) as Step));
  host.append(...steps, hint, run, back, next);

  function current(): Step | null {
    switch (store.ui.tab) {
      case 'start': return 0;
      case 'orrery': return 1;
      case 'karte': return regions ? 3 : 2;
      case 'klima': return 4;
      default: return null;
    }
  }

  function go(step: Step): void {
    regions = step === 3;
    if (step === 1) openGroup('sun');
    // the Karte tab holds two steps: going from one to the other keeps the globe as it is
    if (store.ui.tab === TAB_OF[step] && step !== 0) {
      if (store.ui.tab === 'karte') scrollKarte();
      return refresh();
    }
    arrive = true;
    show(TAB_OF[step]);
  }

  function scrollKarte(): void {
    if (regions) focusRegions();
    // step 2: past the explanations, so that the tools and most of the globe are in the window together
    else {
      const row = document.querySelector('[data-tool]')?.closest('.controls-row'), main = host.closest('.main'), bar = host.parentElement;
      // measured, not a CSS margin: the sticky bar grows with the lines the steps and tabs take in a narrow window
      if (row && main && bar) main.scrollTop += row.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - 12;
    }
  }

  /** Step 3: brings the region table below the globe into view; without a region yet, the cursor goes to the name. */
  function focusRegions(): void {
    const name = document.querySelector<HTMLInputElement>('[data-region-new]');
    if (!name) return;
    name.scrollIntoView({ block: 'nearest' });
    if (!store.world.regions.length && !store.readOnly) name.focus({ preventScroll: true });
  }

  /** The guidance of a step, and whether step 4 offers a run. */
  function guidance(step: Step | null): [string, boolean] {
    if (step === 1) {
      const c = deriveConstellation(store.params.sun, store.params.planet);
      return [
        t('Stern und Abstand links unter „Hauptsonne“ einstellen. Einstrahlung {s} W/m² · Jahr {d} Erdtage · Sonnenscheibe {deg}°', {
          s: fmtNum(c.S0, 0), d: fmtNum(c.yearDays, 1), deg: fmtNum(c.starDiamDeg, 2),
        }),
        false,
      ];
    }
    if ((step === 2 || step === 3) && store.readOnly) return [t('Diese Welt ist schreibgeschützt: Karte und Länder lassen sich ansehen, nicht ändern.'), false];
    if (step === 2) return [t('Über dem Globus ein Werkzeug wählen und Land, Meer und Relief malen. Das Klima rechnet erst in Schritt 4.'), false];
    if (step === 3) return [t('Unter dem Globus ein Land als Region benennen, dann mit den Werkzeugen über dem Globus malen („Region“) oder füllen („Füllen“). Regionen bisher: {n}', { n: fmtNum(store.world.regions.length, 0) }), false];
    if (step !== 4) return ['', false];
    if (store.busy) return [t('Das Klima wird gerechnet …'), false];
    if (store.error) return [t('Der letzte Klimalauf ist fehlgeschlagen, siehe die Meldung oben.'), false];
    // a read-only world keeps its land mode: no run is offered that would change it
    if (store.params.planet.landMode !== 'map') return [t('Dieses Klima liest die Karte nicht: Die Landverteilung kommt aus der Parameterleiste.'), !store.readOnly];
    if (store.mapStale) return [t('Die Karte wurde geändert, seit dieses Klima gerechnet wurde.'), !store.readOnly];
    return [t('Dieses Klima ist aus deiner Karte gerechnet (Landanteil je Breite). Je Zelle zeigen es die Klima-Ebenen im Tab Karte.'), false];
  }

  function refresh(): void {
    const c = current();
    steps.forEach((b, s) => (s === c ? b.setAttribute('aria-current', 'step') : b.removeAttribute('aria-current')));
    const [text, offer] = guidance(c);
    hint.textContent = text;
    hint.title = text;
    run.style.display = offer ? '' : 'none';
    back.style.display = c ? '' : 'none';
    next.style.display = c && c < 4 ? '' : 'none';
  }

  store.subscribe(refresh);
  store.regionListeners.add(refresh);
  refresh();
  return {
    go,
    tabPicked: () => void (regions = arrive = false),
    karteMounted: () => {
      if (arrive) scrollKarte();
      arrive = false;
    },
    refresh,
  };
}

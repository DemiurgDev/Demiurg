// The assumptions of the tool and, per topic, what it does not capture.
// Contract: data only, worded through t() in the current language (call assumptions() after setLang). Read by the
// assumptions view (src/ui/views/annahmen.ts) and by scripts/docs.ts, which writes every `limit` into the "Limits"
// section of README.md and README.de.md. An entry has an assumption (`text`), a limit, or both; no DOM here.
import moisture from '../../config/moisture-result.json';
import stations from '../../config/stations-result.json';
import { fmtNum } from '../i18n/format';
import { t } from '../i18n/t';

export interface Assumption {
  topic: string;
  /** What the tool assumes; empty for an entry that only states a limit. */
  text: string;
  /** What is not captured, or how far off the result is. */
  limit?: string;
}

/** Model minus observation in January at one station of the published table, K, without sign. */
const miss = (id: string): { jan: number; jul: number } => {
  const r = stations.rows.find((x) => x.id === id);
  return r ? { jan: Math.abs(r.janModel - r.janObs), jul: Math.abs(r.julModel - r.julObs) } : { jan: NaN, jul: NaN };
};
/** "13–14": the smaller and the larger of the January and July misses, whole kelvin. */
const range = (id: string): string => {
  const m = miss(id);
  return `${fmtNum(Math.min(m.jan, m.jul), 0)}–${fmtNum(Math.max(m.jan, m.jul), 0)}`;
};

export function assumptions(): Assumption[] {
  return [
    {
      topic: t('Klimamodell'),
      text: t('1D-Energiebilanzmodell (zonale Mittel) mit Jahresgang, 2°-Bänder, Zeitschritte von etwa einem Erdtag (365 je Erdjahr), Crank-Nicolson; Einschwingen ab eisfreiem Warmstart (25 °C) bis zur Konvergenz.'),
    },
    {
      topic: t('Land und Meer'),
      text: t('Je Breite eine Land- und eine Meersäule, gekoppelt über die zonal durchmischte Luft (Land ν·f_Meer·(0,5/f_Land)^q, Meer ν·f_Land·(0,5/f_Land)^q). Küste und Binnenland sind diagnostische Landsäulen ohne Rückwirkung.'),
    },
    {
      topic: t('Schmales Land'),
      text: t('Der Austausch zwischen Land und Meer läuft über die Küsten. Je kleiner der Landanteil eines Breitenbands, desto schmaler ist sein Land und desto mehr davon liegt nahe der Küste; deshalb wächst der Austausch je Landfläche mit (0,5/f_Land)^q (q geeicht). Vorher fror das wenige Land der Südhalbkugel im Winter neben einem milden Meer ein. Die Küstensäule koppelt dabei nie schwächer als die Landsäule ihres Bandes (eine Küste ist mindestens so maritim wie das Landmittel).'),
      limit: t('Nicht erfasst: die wirkliche Form der Kontinente (ein Band kennt nur seinen Landanteil).'),
    },
    {
      topic: t('Binnenland nach Breite'),
      text: t('Der Austausch der Binnenland-Säule mit dem Meer folgt ν_B·(1 + b₂·P₂(sin φ)) mit negativem b₂ (geeicht): In niedrigen Breiten kann die Atmosphäre kaum waagrechte Temperaturgegensätze halten (schwache Corioliskraft), Land- und Meerluft mischen sich rasch; zu den Polen schirmt die Rotation die Kontinentalluft ab. Dieselbe Form hat der Transport D.'),
      limit: t('Nicht erfasst: Lage und Größe einzelner Kontinente, Inversionen (Jakutsk).'),
    },
    {
      topic: t('Bezugshöhe'),
      text: t('Alle Säulen des Modells sind Temperaturen auf Meereshöhe; die Temperatur-Ebene der Karte zieht 6,5 K je km Höhe ab. Auch das globale Mittel ist ein Mittel auf Meereshöhe: Die echte Erde hat an ihrer wirklichen Oberfläche etwa 14,0 °C (1961–1990), auf Meereshöhe umgerechnet etwa 15,5 °C, weil ihr Land im Mittel 793 m hoch liegt.'),
    },
    {
      topic: t('Transport'),
      text: t('Diffusion des zonalen Mittels, gleich verteilt auf Land und Meer. D(φ) = D·(1 + d₂·P₂(sin φ)) (geeicht). Annahme D ∝ R⁻¹ für andere Planetenradien.'),
    },
    {
      topic: t('Meereis'),
      text: t('Thermodynamisch nach Wagner & Eisenman (2015): Eisdicke aus der Enthalpie, Wärmeleitung 2 W/(m·K), eine Schmelz-/Gefriertemperatur −1,8 °C, Ozeanwärme unter dem Eis (geeicht). Ohne Meereis ist das Polarmeer 6 K zu warm.'),
    },
    {
      topic: t('Schnee auf Land'),
      text: t('Eigene Schnee-Albedo und Schwelle (geeicht), weicher tanh-Übergang.'),
    },
    {
      topic: t('Konvektive Kopplung'),
      text: t('Ist Land wärmer als Meer, wird die Kopplung mit dem Faktor verstärkt (konvektive Grenzschicht); ist es kälter, bleibt sie schwach (Inversion). Ohne das werden Landsommer viel zu heiß.'),
    },
    {
      topic: t('Monat'),
      text: t('Ein Monat ist ein Zwölftel des Jahres. Das Modelljahr beginnt mit der Frühlings-Tagundnachtgleiche im Norden: Monat 1 fängt auf der Erde um den 20. März an, nicht am 1. Januar.'),
    },
    {
      topic: t('Ringschatten'),
      text: t('Strahl vom Oberflächenpunkt zur Sonne; trifft er die Äquatorebene zwischen Innen- und Außenradius, wird er geschwächt. Schräger Lichtweg T^(1/sin|δ|) (physikalisch; abschaltbar für konstante Transmission). ≥ 48 Stützstellen über den lichten Tag.'),
    },
    {
      topic: t('Ringlicht'),
      text: t('Einfachstreuung, isotrope Teilchen, Planetenschatten als Zylinder, keine Extinktion in der Atmosphäre. Sternwochen-Schwelle 0,05 lx. Nur Anzeige.'),
    },
    {
      topic: t('Stern, Abstand, Jahr'),
      text: t('Jahreslänge nach Kepler aus Sternmasse und Bahnhalbachse, √(a³/M) Erdjahre (Planetenmasse und Gaststerne vernachlässigt). Einstrahlung S₀·L/a². Hauptreihe: L = M⁴ wie bei den Gaststernen (gegen gemessene Sterne auf etwa einen Faktor 1,6 genau, für K-Zwerge zu hell) und R = M^0,8 (etwa 15 %), gedacht für 0,6 bis 1,4 M☉; die Leuchtkraft bleibt ein eigener Regler. „Jahr“ heißt überall das Jahr des Planeten; nur die Wärmekapazitäten stehen in Erdjahren, damit ein anderes Jahr die Eichung nicht verschiebt. Die Zeitachse folgt dem Jahr: Ein Schritt dauert immer etwa einen Erdtag wie in der Eichung (365 Schritte je Erdjahr, mindestens 48 je Jahr des Planeten), „Tag des Jahres“ zählt also Erdtage und nicht Ortstage; die 12 Monate bleiben gleiche Teile des Jahres. Das Ergebnis hängt etwas an der Schrittlänge: Mit einem Viertel davon wäre es ab einem Erdjahr im globalen Mittel rund 0,4 K wärmer (in der Eichung enthalten), bei 0,3 Erdjahren 0,7 K, an der Eiskante mehrere K. Nur Gaststern-Zyklen über 40.000 Schritte (etwa 110 Erdjahre) rechnen mit längeren Schritten und werden dadurch zu kalt; ab 2 Erdtagen je Schritt steht ein Hinweis unter den Sonnen-Reglern. Beim Einschwingen zählen die Mindest- und Höchstjahre bei kürzeren Jahren in Erdjahren. Gebundene Rotation innerhalb von 0,46 AE·M^(1/3) (Kasting u. a. 1993) und Monde außerhalb des halben Hill-Radius werden nur gemeldet.'),
      limit: t('Nicht erfasst: Alter und Spektrum des Sterns (Albedo und Abstrahlung bleiben die der Erde), ein durchgehendes Treibhaus bei hoher Einstrahlung.'),
    },
    {
      topic: t('Gaststerne'),
      text: t('Leuchtkraft L ∝ M⁴; die Umlaufzeit folgt aus den Massen der drei Sterne und zählt in Jahren des Planeten. Zusätzliche Einstrahlung mit eigener Deklination (inkl. Ringschatten). Transient über einen vollen Umlauf. „Helles Jahr“: Fluss ≥ Schwelle·Maximum. Licht am Boden: 100.000 lx entsprechen der Sonne.'),
    },
    {
      topic: t('Zirkulation'),
      text: t('ITCZ = Breite des Temperaturmaximums der Meersäule, Monsun = dasselbe mit der Landsäule (Suche bis ±45°). Hadley-Grenze 30°·(R/R⊕)^−0,6·(Tag/24 h)^0,6, Grenze Westwind/Polar entsprechend ab 60°. Regengürtel ±10° um die ITCZ.'),
    },
    {
      topic: t('Feuchte'),
      text: t('immerfeucht: ≥ 10 Monate im Regengürtel; wechselfeucht: 1–9 Monate (Monsun/Savanne); Trockengürtel: Hadley-Grenze −8° bis +7° ohne Regenmonat; außertropisch feucht bis zur Polarzelle, danach polar.'),
    },
    {
      topic: t('Monde'),
      text: t('Fallmond in der Äquatorebene; Durchmesser und Dichte sind frei wählbar. Sinkrate mit k₂/Q = 0,025 bis 0,001. Hauptmond mit Erdmond-Masse.'),
    },
    {
      topic: t('Erde je Breite'),
      text: t('Landanteil der Erde je 10°-Band aus ETOPO 2022 (dieselbe Karte wie die Erd-Testwelt), zwischen den Bandmitten linear.'),
      limit: t('Nicht erfasst: Länge, Höhe, Eisschilde.'),
    },
    {
      topic: t('Land aus der Karte'),
      text: t('Landverteilung „aus der Karte“: Aus der gemalten Karte geht nur der Landanteil je 2°-Breitenband ins Modell ein (flächengewichtet). Geeicht wird mit der Erd-Tabelle (10°-Bänder), die seit der Neueichung aus derselben ETOPO-Karte stammt. Die Erde aus der Karte (2°-Bänder) kommt 0,2 K wärmer heraus als mit der Erd-Tabelle.'),
      limit: t('Zwei Karten mit derselben Bandtabelle ergeben dasselbe Klima: Die Lage der Kontinente in der Länge, ihre Form, Küstenlänge, Höhe, Eisschilde und Bewuchs wirken nicht. Das Modell ist nur an der Erde geeicht (71 % Ozean): Mit mehr Ozean wird es im Modell kälter (mit Erd-Parametern von 17 °C bei 40 % auf 7 °C bei 100 % Ozean), weil helles Meereis dunkleres verschneites Land ersetzt; diese Steigung ist nicht geprüft, echte Wasserwelten müssen ihr nicht folgen. Außerhalb von 40–90 % Ozean warnt die Kopfzeile.'),
    },
    {
      topic: t('Land und Meeresspiegel'),
      text: t('Land ist jede Zelle über dem Meeresspiegel.'),
      limit: t('Becken unter dem Meeresspiegel zählen als Ozean, auch wenn sie im Binnenland liegen (Totes Meer, Kaspische Senke); Seen über dem Meeresspiegel zählen als Land. Es wird nicht geprüft, ob das Meer ein Becken erreicht.'),
    },
    {
      topic: t('Zufallswelt'),
      text: t('Zufällige Karte vom Startbildschirm: Rauschen auf der Kugel, auf der Höhe abgeschnitten, die den gewünschten Ozeananteil ergibt (auf etwa 0,1 % genau). Die Höhen (bis 6.500 m, Meer bis −6.000 m) wachsen nur mit dem Abstand vom Schnittniveau und sind Annahmen. Stern, Bahn und Planet kommen aus der Erd-Voreinstellung.'),
      limit: t('Keine Geologie: keine Platten, Gebirgsketten, Schelfe, Flüsse oder Erosion.'),
    },
    {
      topic: t('Temperatur je Zelle'),
      text: t('Die Ebenen Temperatur, Klimazone und Meereis der Karte sind eine Diagnose aus den Säulen des zonalen Modells; sie wirken nicht auf das Klima zurück. Landzelle = Landsäule ihres Breitenbands + (Kontinentalität − Bandmittel der Kontinentalität) × (Binnenland − Küste) − Höhenabnahme × Höhe über dem Meeresspiegel; Meerzelle = Meersäule. Das flächengewichtete Mittel der auf Meereshöhe umgerechneten Landzellen eines Bands ist genau die Landsäule des Modells. Der Fehler an Erd-Stationen steht in der Tabelle unten.'),
      limit: t('Nicht erfasst: Meeresströmungen und alles andere, was von der Länge abhängt (stehende Wellen, Monsune), Kaltluftseen und Inversionen, Hanglage, die Albedo von Hochland und Eisschilden. Meereis friert je Breitenband als Ganzes. An den Grenzen der 2°-Bänder kann die Ebene Stufen zeigen: auf der Erde meist unter 0,5 K, bis gut 7 K dort, wo die Landsäule des Modells selbst springt (Eis- und Schneegrenze; gemessen 7,3 K bei 54° S).'),
    },
    {
      topic: t('Kontinentalität'),
      text: t('Je Zelle ein Gewicht von 0 (Seeluft) bis 1 (Binnenland): Die Luft zieht entlang der Breite mit den Windgürteln des Modells (Passat aus Osten bis zur Hadley-Grenze, Westwind bis zur Grenze Westwind/Polar, polare Ostwinde) und nähert sich über Land mit 3.000 km Abklinglänge der 1, über Meer mit 1.000 km der 0; an den Gürtelgrenzen wird über ±5° gemischt, danach über ±3° Breite gemittelt. Die vier Zahlen sind plausible runde Werte, mit Blick auf die Stationstabelle unten gewählt, aber nicht geeicht: der Stationsfehler hängt kaum an ihnen, der Gegensatz entlang einer Breite (London gegen Irkutsk) dagegen stark.'),
      limit: t('Für die Kontinentalität und damit die Temperatur lenken oder stauen Gebirge den Wind nicht (kein Schutz im Lee); Regenschatten kennt nur die Feuchte-Ebene.'),
    },
    {
      topic: t('Höhenabnahme'),
      text: t('Fest 6,5 K je km Höhe über dem Meeresspiegel. Der Wert kommt aus feuchten Prozessen der Erdatmosphäre und wird nicht mit der Schwerkraft skaliert.'),
      limit: t('Hochebenen sind in Wirklichkeit deutlich wärmer als freie Luft in gleicher Höhe; auf der Karte kommen sie zu kalt heraus (Lhasa {lhasa} K).', { lhasa: range('lhasa') }),
    },
    {
      topic: t('Neu berechnen'),
      text: t('Malen rechnet nichts. Das Klima liest die Karte bei jedem Modelllauf, wie sie dann ist; nach einer Kartenänderung zeigt die Kopfzeile „Klima veraltet“ (liest das Klima die Karte gar nicht: „Karte nicht im Klima“), bis neu gerechnet wird (Knopf „Neu berechnen“; mit Landverteilung „aus der Karte“ auch jede Regleränderung). Der Abstand zur Schneeball-Schwelle wird danach mit derselben Karte gerechnet.'),
    },
    {
      topic: t('Zonales Modell'),
      text: '',
      limit: t('Die geografische Länge ändert die Temperatur der Breitenbänder nicht. Nicht erfasst: Meeresströmungen und Meerengen, stehende Wellen, Monsunzirkulation, vom Gelände abgelenkte Winde, Seen.'),
    },
    {
      topic: t('Höhe im Modell'),
      text: '',
      limit: t('Die Höhe wirkt nicht auf die Energiebilanz zurück: Hochländer und Eisschilde erhöhen die Albedo nicht; die Temperatur-Ebene zieht die Höhe erst nachträglich ab.'),
    },
    {
      topic: t('Treibhaus und Wolken'),
      text: '',
      limit: t('An der Erde geeicht und unabhängig vom Ozeananteil: Eine fast trockene oder fast ertrunkene Welt behält Wasserdampf und Wolken der Erde.'),
    },
    {
      topic: t('Schneeball-Schwelle'),
      text: '',
      limit: t('1D-Modelle kippen früher in einen Schneeball als volle Klimamodelle. Nahe der Schwelle kann eine kleine Änderung der Karte das Ergebnis umwerfen.'),
    },
    {
      topic: t('Fehler der Eichung'),
      text: '',
      limit: t('Die Landsäule ist im Sommer bei 10–40° N und 20–50° S 3 bis 6 K zu kalt (keine Wüsten, eine Albedo für Land und Meer). Von 32 Zielwerten über Land sind 15 verfehlt.'),
    },
    {
      topic: t('Fehler an Wetterstationen'),
      text: '',
      limit: t('Die Temperatur-Ebene weicht an {n} Wetterstationen im Mittel (RMSE) um {jan} K im Januar und {jul} K im Juli ab. Ohne Meeresströmungen ist Reykjavik im Januar {rey} K zu kalt, ohne sibirische Inversion Jakutsk {yak} K zu warm.', {
        n: fmtNum(stations.rows.length, 0),
        jan: fmtNum(stations.rmse.jan, 1),
        jul: fmtNum(stations.rmse.jul, 1),
        rey: fmtNum(miss('reykjavik').jan, 0),
        yak: fmtNum(miss('yakutsk').jan, 0),
      }),
    },
    {
      topic: t('Feuchte-Ebenen (experimentell)'),
      text: '',
      limit: t('Die Winde folgen nur aus Breite und Jahreszeit, nicht aus der Länge: Das Hinterland der feuchten Ostküsten bei 25–40° ist zu trocken (Osten der USA, Südostchina), der Monsun reicht nicht weit genug nach Norden. Steppe und Wüste bedecken auf der Erde {model} % des Landes (in Wirklichkeit {earth} %), aber nicht überall an der richtigen Stelle. Nicht erfasst: Tiefdruckgebiete, Meeresströmungen, Verdunstungsnachfrage, Regenzeiten, Seen, Flüsse, Bewuchs. Der Index ist ein relatives Regenangebot, keine Millimeter.', {
        model: fmtNum(moisture.dryShare * 100, 0),
        earth: fmtNum(moisture.earthDryShare * 100, 0),
      }),
    },
  ];
}

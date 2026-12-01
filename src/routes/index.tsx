import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, List, BarChart3, CalendarDays, Trash2, Download, LogOut, Upload, Pencil, Settings, Monitor, Sun, Moon, Smartphone, ChevronDown } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, XAxis, YAxis, ResponsiveContainer, Tooltip, PieChart, Pie, Cell } from "recharts";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { Fiets, Trui } from "@/components/Fiets";
import { Inloggen } from "@/components/Inloggen";
import { Importeren } from "@/components/Importeren";
import { getThema, setThema, type Thema } from "@/lib/thema";
import { authPost, getStatus, NietIngelogd, onthoudSessie, onthoudenSessie, vergeetSessie } from "@/lib/auth";
import { KLASSIEKERS, LANDEN, getLand, setLand, type Land } from "@/lib/land";
import { InstallPopup } from "@/components/InstallPopup";
import { installatieAlGetoond, isGeinstalleerd, kanDirectInstalleren, onthoudInstallatieGetoond, platform } from "@/lib/installeren";
import { aantalWachtend, lokaleRitten, plaatsInWachtrij, plaatsLeegInWachtrij, synchroniseer, wisLokaleData } from "@/lib/sync";
import { GEVOEL, MAANDEN, WEER, fmtTijd, downloadCsv, nieuwId, snelheid, type Gevoel, type Ride, type Weer } from "@/lib/rides";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Fietslog – wielerdagboek" },
      { name: "description", content: "Houd je fietsritten bij: afstand, tijd, weer en gevoel, met grafieken en overzichten." },
      { property: "og:title", content: "Fietslog – wielerdagboek" },
      { property: "og:description", content: "Houd je fietsritten bij met grafieken en maand- en jaaroverzichten." },
      { property: "og:type", content: "website" },
    ],
  }),
  component: App,
});

type Tab = "nieuw" | "ritten" | "grafieken" | "overzicht" | "instellingen";
type AuthState = "laden" | "offline" | "login" | "setup" | "ok";
const today = () => new Date().toISOString().slice(0, 10);

// Kleur per gevoel: groen = zeer goed, geel = goed, oranje = matig, rood = slecht
const GEVOEL_KLEUR: Record<Gevoel, string> = {
  "zeer goed": "var(--groen)", goed: "var(--geel)", matig: "var(--oranje)", slecht: "var(--rood)",
};

function Splash({ children }: { children?: React.ReactNode }) {
  return (
    <div className="hero-band flex min-h-screen flex-col items-center justify-center rounded-none px-6 text-center">
      <Fiets className="h-24 w-auto text-[color:var(--hero-accent)]" />
      <p className="font-display mt-2 text-4xl uppercase tracking-wide">Fietslog</p>
      {children}
    </div>
  );
}

function App() {
  const [auth, setAuth] = useState<AuthState>("laden");
  const [naam, setNaam] = useState<string | null>(null);
  const check = () =>
    getStatus()
      .then((s) => {
        if (s.ingelogd) { onthoudSessie(s.gebruikersnaam); setNaam(s.gebruikersnaam); setAuth("ok"); }
        else { vergeetSessie(); setAuth(s.ingesteld ? "login" : "setup"); }
      })
      .catch(() => {
        // NAS niet bereikbaar: was je hier eerder ingelogd, dan open je de app met de ritten van dit toestel.
        const sessie = onthoudenSessie();
        if (sessie) { setNaam(sessie.naam); setAuth("ok"); } else setAuth("offline");
      });
  useEffect(() => { void check(); }, []);
  // Service worker (alleen mogelijk via https): bewaart de app zelf op het toestel, zodat ze ook opent als de NAS uit ligt.
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    navigator.serviceWorker.register("/sw.js")
      .then(() => navigator.serviceWorker.ready)
      .then((reg) => {
        const urls = performance.getEntriesByType("resource").map((r) => r.name).filter((u) => new URL(u).origin === location.origin && !u.includes("/api/"));
        reg.active?.postMessage({ type: "cache", urls: ["/", ...urls] });
      })
      .catch(() => {});
  }, []);

  if (auth === "laden") return <Splash><p className="mt-3 text-sm text-[color:var(--hero-fg)]/60">Even laden…</p></Splash>;
  if (auth === "offline") return (
    <Splash>
      <p className="mt-3 max-w-xs text-[color:var(--hero-fg)]/80">De server is niet bereikbaar. Controleer je verbinding en probeer opnieuw.</p>
      <button onClick={() => { setAuth("laden"); void check(); }} className="knop-accent font-display mt-5 rounded-xl px-8 py-2 text-xl uppercase">Opnieuw proberen</button>
    </Splash>
  );
  if (auth === "login" || auth === "setup") return <><Inloggen eersteKeer={auth === "setup"} onKlaar={() => void check()} /><Toaster position="top-center" /></>;
  return <Ritlog naam={naam} onVerlopen={() => { vergeetSessie(); setAuth("login"); }} onUitloggen={async () => { const f = await authPost("logout"); if (f) { toast.error("Uitloggen lukt alleen met verbinding met de NAS."); return; } vergeetSessie(); wisLokaleData(); setAuth("login"); }} />;
}

function Ritlog({ naam, onVerlopen, onUitloggen }: { naam: string | null; onVerlopen: () => void; onUitloggen: () => void }) {
  const [rides, setRides] = useState<Ride[]>(() => lokaleRitten());
  const [tab, setTab] = useState<Tab>("nieuw");
  const [wachtend, setWachtend] = useState(() => aantalWachtend());
  const offlineGeweest = useRef(false);
  const [installOpen, setInstallOpen] = useState(false);
  const [land, setLandKeuze] = useState<Land>("it");
  useEffect(() => { setLandKeuze(getLand()); }, []);
  // Bij het eerste bezoek (alleen op gsm/tablet in de browser) één keer uitleggen hoe je de app installeert.
  useEffect(() => {
    if (installatieAlGetoond() || isGeinstalleerd()) return;
    const t = setTimeout(() => {
      if (platform() === "andere" && !kanDirectInstalleren()) return;
      onthoudInstallatieGetoond(); setInstallOpen(true);
    }, 1500);
    return () => clearTimeout(t);
  }, []);
  const fout = (e: unknown, tekst: string) => { if (e instanceof NietIngelogd) onVerlopen(); else toast.error(tekst); };
  // Stuurt wachtende wijzigingen naar de NAS en haalt de actuele lijst op.
  const sync = useCallback(async (melding = true) => {
    try {
      const r = await synchroniseer();
      setWachtend(aantalWachtend());
      if (r.status === "ok") {
        setRides(r.ritten);
        if (offlineGeweest.current) { offlineGeweest.current = false; toast.success("De NAS is weer bereikbaar: je ritten zijn gesynchroniseerd."); }
      } else if (aantalWachtend() > 0 && !offlineGeweest.current) {
        offlineGeweest.current = true;
        if (melding) toast.info("De NAS is niet bereikbaar. Je rit staat veilig op dit toestel en wordt later verstuurd.");
      }
    } catch (e) { fout(e, "Synchroniseren mislukt"); }
  }, []);
  useEffect(() => {
    void sync(false);
    const opnieuw = () => void sync(false);
    const zichtbaar = () => { if (document.visibilityState === "visible") opnieuw(); };
    window.addEventListener("online", opnieuw);
    document.addEventListener("visibilitychange", zichtbaar);
    const timer = setInterval(() => { if (aantalWachtend() > 0) opnieuw(); }, 20000);
    return () => { window.removeEventListener("online", opnieuw); document.removeEventListener("visibilitychange", zichtbaar); clearInterval(timer); };
  }, [sync]);
  const update = (r: Ride[], backup = false) => { plaatsInWachtrij(rides, r, backup); setRides(r); setWachtend(aantalWachtend()); void sync(); };
  const wisAlles = () => {
    if (!rides.length) return;
    if (!confirm(`Alle ${rides.length} ritten verwijderen?`)) return;
    if (!confirm("Echt zeker? Er wordt eerst een back-up op de NAS gemaakt (rides.backup-….json), maar in de app kun je dit niet ongedaan maken.")) return;
    plaatsLeegInWachtrij(); setRides([]); setWachtend(aantalWachtend()); void sync();
    toast.success("Alle ritten verwijderd");
  };
  const uitloggen = () => {
    if (aantalWachtend() > 0) { toast.error("Er wachten nog ritten op de NAS. Log pas uit als ze verstuurd zijn."); return; }
    onUitloggen();
  };
  // De hoofdpagina toont enkel het huidige jaar; alle jaren samen zie je bij Grafieken en Overzicht.
  const huidigJaar = new Date().getFullYear();
  const ritenDitJaar = rides.filter((r) => r.datum.startsWith(String(huidigJaar)));
  const totKm = ritenDitJaar.reduce((s, r) => s + r.km, 0);
  const totMin = ritenDitJaar.reduce((s, r) => s + r.minuten, 0);

  return (
    <div className="min-h-screen bg-background pb-28">
      <header className="hero-band px-5 pb-16">
        <div className="fiets-baan" aria-hidden="true"><div className="fiets-rijdt"><Fiets rijdt className="fiets-wip h-full w-auto text-[color:var(--hero-accent)] opacity-40" /></div></div>
        <div className="relative mx-auto max-w-md md:max-w-2xl">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-display text-2xl uppercase tracking-wide text-[color:var(--hero-accent)]">Fietslog</p>
              {naam && <p className="text-xs text-[color:var(--hero-fg)]/60">Hoi {naam}!</p>}
            </div>
            <button onClick={() => setTab("instellingen")} aria-label="Instellingen" className={`rounded-full p-2 active:bg-[color:var(--hero-fg)]/20 ${tab === "instellingen" ? "bg-[color:var(--hero-fg)] text-[color:var(--hero-2)]" : "bg-[color:var(--hero-fg)]/10 text-[color:var(--hero-fg)]/80"}`}><Settings className="h-5 w-5" /></button>
          </div>
          <p className="mt-4 text-xs font-bold uppercase tracking-wider text-[color:var(--hero-fg)]/60">{huidigJaar}</p>
          <div className="mt-1 flex items-end gap-4">
            <div className="bib"><span className="font-display text-6xl leading-none">{totKm.toFixed(0)}</span><span className="font-display ml-1 text-2xl">km</span></div>
            <div className="pb-1 text-sm text-[color:var(--hero-fg)]/80"><p><b className="text-[color:var(--hero-fg)]">{ritenDitJaar.length}</b> ritten</p><p><b className="text-[color:var(--hero-fg)]">{fmtTijd(totMin)}</b> in het zadel</p></div>
          </div>
        </div>
      </header>
      <main className="mx-auto mt-6 max-w-md px-4 md:max-w-2xl">
        {wachtend > 0 && (
          <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-xl border-2 border-foreground bg-card p-3 text-sm">
            <span><b>{wachtend}</b> {wachtend === 1 ? "rit wacht" : "ritten wachten"} op de NAS. Ze staan veilig op dit toestel.</span>
            <button onClick={() => void sync()} className="knop-accent shrink-0 rounded-lg px-3 py-1 text-sm font-bold">Nu proberen</button>
          </div>
        )}
        {tab === "nieuw" && <RitFormulier titel="Nieuwe rit" opslaanTekst="Rit opslaan" onSave={(r) => { update([r, ...rides]); toast.success("Rit opgeslagen!"); setTab("ritten"); }} />}
        {tab === "ritten" && <Ritten rides={rides} onDelete={(id) => update(rides.filter((r) => r.id !== id))} onEdit={(r) => { update(rides.map((x) => (x.id === r.id ? r : x))); toast.success("Rit bijgewerkt"); }} />}
        {tab === "grafieken" && <Grafieken rides={rides} />}
        {tab === "overzicht" && <Overzicht rides={rides} land={land} />}
        {tab === "instellingen" && <Instellingen naam={naam} rides={rides} onImport={(nieuw) => { update([...rides, ...nieuw], true); setTab("ritten"); }} onUitloggen={uitloggen} onInstalleren={() => setInstallOpen(true)} onWisAlles={wisAlles} land={land} onLand={(l) => { setLand(l); setLandKeuze(l); }} />}
      </main>
      <nav className="nav-bar fixed inset-x-0 bottom-0 border-t border-white/10">
        <div className="mx-auto grid max-w-md grid-cols-4 md:max-w-2xl px-2 pt-2 pb-1">
          {([["nieuw", Plus, "Nieuw"], ["ritten", List, "Ritten"], ["grafieken", BarChart3, "Grafieken"], ["overzicht", CalendarDays, "Overzicht"]] as const).map(([k, Icon, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`flex flex-col items-center gap-1 text-xs font-bold uppercase tracking-wide ${tab === k ? "text-[var(--rosa)]" : "text-white/60"}`}>
              <span className={`rounded-full px-4 py-1 ${tab === k ? "nav-actief" : ""}`}><Icon className="h-6 w-6" /></span>{l}
            </button>
          ))}
        </div>
      </nav>
      <InstallPopup open={installOpen} onOpenChange={setInstallOpen} />
      <Toaster position="top-center" />
    </div>
  );
}

function Card({ children, title, className = "" }: { children: React.ReactNode; title?: string; className?: string }) {
  return <section className={`mb-4 rounded-2xl border border-border bg-card p-5 shadow-card ${className}`}>{title && <h2 className="font-display mb-3 text-2xl uppercase text-card-foreground"><span className="kop-streep" />{title}</h2>}{children}</section>;
}
const inputCls = "w-full rounded-xl border-2 border-input bg-background px-4 py-3 text-lg text-foreground outline-none focus:border-foreground";
const labelCls = "mb-1 block text-xs font-bold uppercase tracking-wider text-muted-foreground";

type RitFormProps = { start?: Ride; titel: string; opslaanTekst: string; onSave: (r: Ride) => void; onAnnuleer?: () => void; onVerwijder?: () => void };

// Formulier voor een nieuwe rit én om een bestaande rit te bewerken.
function RitFormulier({ start, titel, opslaanTekst, onSave, onAnnuleer, onVerwijder }: RitFormProps) {
  const [datum, setDatum] = useState(start?.datum ?? today());
  const [km, setKm] = useState(start ? String(start.km).replace(".", ",") : "");
  const [uren, setUren] = useState(start ? String(Math.floor(start.minuten / 60)) : "");
  const [min, setMin] = useState(start ? String(Math.round(start.minuten % 60)) : "");
  const [opm, setOpm] = useState(start?.opmerking ?? "");
  const [weer, setWeer] = useState<Weer | "">(start ? start.weer : "zonnig");
  const [gevoel, setGevoel] = useState<Gevoel | "">(start ? start.gevoel : "goed");
  const k = parseFloat(km.replace(",", "."));
  const t = (parseInt(uren || "0") || 0) * 60 + (parseInt(min || "0") || 0);
  const submit = () => {
    if (!k || k <= 0) { toast.error("Vul de afstand in"); return; }
    if (t <= 0) { toast.error("Vul de tijd in"); return; }
    try {
      onSave({ id: start?.id ?? nieuwId(), datum, km: k, minuten: t, opmerking: opm.trim(), weer, gevoel });
    } catch {
      toast.error("Opslaan is niet gelukt. Probeer het opnieuw.");
    }
  };
  return (
    <Card title={titel}>
      <div className="space-y-4">
        <label className="block"><span className={labelCls}>Datum</span><input type="date" className={inputCls} value={datum} onChange={(e) => setDatum(e.target.value)} /></label>
        <label className="block"><span className={labelCls}>Afstand (km)</span><input inputMode="decimal" placeholder="bv. 42,5" className={inputCls} value={km} onChange={(e) => setKm(e.target.value)} /></label>
        <div><span className={labelCls}>Tijd</span>
          <div className="flex gap-2"><input inputMode="numeric" placeholder="uren" className={inputCls} value={uren} onChange={(e) => setUren(e.target.value)} /><input inputMode="numeric" placeholder="minuten" className={inputCls} value={min} onChange={(e) => setMin(e.target.value)} /></div>
          {k > 0 && t > 0 && <p className="mt-2 text-sm font-semibold text-muted-foreground">Gemiddeld: <span className="font-display text-xl text-foreground">{snelheid(k, t).toFixed(1).replace(".", ",")} km/u</span></p>}
        </div>
        <label className="block"><span className={labelCls}>Opmerking / route</span><textarea rows={2} placeholder="bv. langs de Schelde naar Temse" className={inputCls} value={opm} onChange={(e) => setOpm(e.target.value)} /></label>
        <div><span className={labelCls}>Weer {start && <span className="font-normal normal-case">(tik opnieuw om te wissen)</span>}</span>
          <div className="grid grid-cols-3 gap-2">{WEER.map((w) => <button key={w.v} type="button" onClick={() => setWeer(weer === w.v ? "" : w.v)} className={`chip ${weer === w.v ? "chip-on" : ""}`}><span className="text-2xl">{w.e}</span>{w.v}</button>)}</div></div>
        <div><span className={labelCls}>Hoe voelde het? {start && <span className="font-normal normal-case">(tik opnieuw om te wissen)</span>}</span>
          <div className="grid grid-cols-4 gap-2">{GEVOEL.map((g) => <button key={g.v} type="button" onClick={() => setGevoel(gevoel === g.v ? "" : g.v)} className={`chip ${gevoel === g.v ? "chip-on" : ""}`}><span className="text-2xl">{g.e}</span>{g.v}</button>)}</div></div>
        <button onClick={submit} className="knop-accent font-display w-full rounded-xl py-3 text-2xl uppercase">{opslaanTekst}</button>
        {onAnnuleer && <button onClick={onAnnuleer} className="w-full rounded-xl border-2 border-foreground py-2 text-lg font-bold">Annuleren</button>}
        {onVerwijder && <button onClick={onVerwijder} className="flex w-full items-center justify-center gap-2 py-1 text-sm font-bold" style={{ color: "var(--rood)" }}><Trash2 className="h-4 w-4" />Deze rit verwijderen</button>}
      </div>
    </Card>
  );
}

/** Kan de app ook openen als de NAS uit ligt? Dat vraagt https + een actieve service worker. */
function useOfflineStatus() {
  const lees = () => {
    if (typeof window === "undefined" || !window.isSecureContext || !("serviceWorker" in navigator))
      return { icoon: "❌", kop: "Offline openen niet mogelijk", uitleg: "De app wordt nu via een onbeveiligd adres (http) geladen en dan staat je browser geen offline start toe. Via https wel. Ritten die je toevoegt terwijl de app open staat, worden altijd bewaard en later naar de NAS gestuurd." };
    if (navigator.serviceWorker.controller)
      return { icoon: "✅", kop: "Actief", uitleg: "De app staat op dit toestel en opent ook als de NAS uit ligt. Nieuwe ritten worden bewaard en later verstuurd." };
    return { icoon: "⏳", kop: "Wordt voorbereid", uitleg: "Herlaad de pagina één keer terwijl de NAS aan staat; daarna werkt offline openen." };
  };
  const [status, setStatus] = useState(lees);
  useEffect(() => {
    setStatus(lees());
    if (!("serviceWorker" in navigator)) return;
    const f = () => setStatus(lees());
    navigator.serviceWorker.addEventListener("controllerchange", f);
    return () => navigator.serviceWorker.removeEventListener("controllerchange", f);
  }, []);
  return status;
}

const THEMAS = [
  { v: "systeem", Icon: Monitor, l: "Systeem" },
  { v: "licht", Icon: Sun, l: "Licht" },
  { v: "donker", Icon: Moon, l: "Donker" },
] as const;

function Instellingen({ naam, rides, onImport, onUitloggen, onInstalleren, onWisAlles, land, onLand }: { land: Land; onLand: (l: Land) => void; naam: string | null; rides: Ride[]; onImport: (nieuw: Ride[]) => void; onUitloggen: () => void; onInstalleren: () => void; onWisAlles: () => void }) {
  const offline = useOfflineStatus();
  const [importOpen, setImportOpen] = useState(false);
  const [themaKeuze, setThemaKeuze] = useState<Thema>("systeem");
  useEffect(() => { setThemaKeuze(getThema()); }, []);
  const knop = "font-display flex w-full items-center justify-center gap-2 rounded-xl border-2 border-foreground bg-card py-3 text-xl uppercase text-foreground";
  return <>
    <Card title="Instellingen">
      {naam && <p className="text-sm text-muted-foreground">Ingelogd als <b className="text-foreground">{naam}</b></p>}
    </Card>
    <Card title="Land">
      <div className="grid grid-cols-3 gap-2">
        {LANDEN.map(({ v, vlag, naam: n }) => (
          <button key={v} type="button" onClick={() => onLand(v)} aria-pressed={land === v} className={`chip ${land === v ? "chip-on" : ""}`}><span className="text-2xl leading-none">{vlag}</span>{n}</button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{LANDEN.find((l) => l.v === land)?.omschrijving}</p>
    </Card>
    <Card title="Achtergrond">
      <div className="grid grid-cols-3 gap-2">
        {THEMAS.map(({ v, Icon, l }) => (
          <button key={v} type="button" onClick={() => { setThema(v); setThemaKeuze(v); }} aria-pressed={themaKeuze === v} className={`chip ${themaKeuze === v ? "chip-on" : ""}`}><Icon className="h-6 w-6" />{l}</button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">“Systeem” volgt de instelling van je gsm of tablet. De keuze geldt voor dit toestel.</p>
    </Card>
    <Card title="Gegevens">
      <div className="space-y-3">
        {importOpen
          ? <Importeren bestaand={rides} onImport={onImport} onSluit={() => setImportOpen(false)} />
          : <button onClick={() => setImportOpen(true)} className={knop}><Upload className="h-5 w-5" />Oude ritten importeren</button>}
        <button onClick={() => downloadCsv(rides)} disabled={!rides.length} className="knop-accent font-display flex w-full items-center justify-center gap-2 rounded-xl py-3 text-xl uppercase disabled:opacity-50"><Download className="h-5 w-5" />Download als CSV</button>
        <button onClick={onWisAlles} disabled={!rides.length} className="font-display flex w-full items-center justify-center gap-2 rounded-xl border-2 border-[var(--rood)] bg-card py-3 text-xl uppercase text-[var(--rood)] disabled:opacity-40"><Trash2 className="h-5 w-5" />Alle ritten verwijderen</button>
      </div>
    </Card>
    <Card title="Offline gebruik">
      <p className="text-sm">{offline.icoon} <b>{offline.kop}</b></p>
      <p className="mt-1 text-xs text-muted-foreground">{offline.uitleg}</p>
    </Card>
    {!isGeinstalleerd() && (
      <Card title="App">
        <button onClick={onInstalleren} className={knop}><Smartphone className="h-5 w-5" />Installeren op je beginscherm</button>
      </Card>
    )}
    <Card title="Account">
      <button onClick={() => confirm("Uitloggen op dit toestel?") && onUitloggen()} className={knop}><LogOut className="h-5 w-5" />Uitloggen</button>
    </Card>
  </>;
}

const em = (list: { v: string; e: string }[], v: string) => list.find((x) => x.v === v)?.e ?? "";

function Ritten({ rides, onDelete, onEdit }: { rides: Ride[]; onDelete: (id: string) => void; onEdit: (r: Ride) => void }) {
  const [bewerkId, setBewerkId] = useState<string | null>(null);
  const sorted = [...rides].sort((a, b) => b.datum.localeCompare(a.datum));
  const nummer = new Map([...rides].sort((a, b) => a.datum.localeCompare(b.datum)).map((r, i) => [r.id, i + 1]));
  if (!sorted.length) return <Card><p className="text-muted-foreground">Nog geen ritten. Voeg je eerste rit toe via “Nieuw”, of importeer je oude ritten via Instellingen (tandwiel rechtsboven).</p></Card>;

  // Per maand groeperen (nieuwste eerst); de laatste 3 maanden staan open, oudere maanden zijn ingeklapt.
  const maanden: { sleutel: string; ritten: Ride[] }[] = [];
  for (const r of sorted) {
    const sleutel = r.datum.slice(0, 7);
    const laatste = maanden[maanden.length - 1];
    if (laatste && laatste.sleutel === sleutel) laatste.ritten.push(r); else maanden.push({ sleutel, ritten: [r] });
  }
  const maandNaam = (sleutel: string) => new Date(`${sleutel}-15`).toLocaleDateString("nl-BE", { month: "long", year: "numeric" });

  return <>
    {maanden.map((m, i) => {
      const km = m.ritten.reduce((t, r) => t + r.km, 0);
      return (
        <details key={m.sleutel} open={i < 3} className="group mb-5">
          <summary className="mb-2 flex cursor-pointer list-none items-center justify-between gap-2 px-1 [&::-webkit-details-marker]:hidden">
            <span className="font-display text-2xl uppercase tracking-wide text-foreground"><span className="kop-streep" />{maandNaam(m.sleutel)}</span>
            <span className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">{m.ritten.length} {m.ritten.length === 1 ? "rit" : "ritten"} · {Math.round(km)} km<ChevronDown className="h-5 w-5 transition-transform group-open:rotate-180" /></span>
          </summary>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {m.ritten.map((r) => r.id === bewerkId ? (
              <div key={r.id} className="col-span-full" ref={(el) => el?.scrollIntoView({ block: "start", behavior: "smooth" })}>
                <RitFormulier start={r} titel="Rit bewerken" opslaanTekst="Wijzigingen opslaan" onSave={(nieuw) => { onEdit(nieuw); setBewerkId(null); }} onAnnuleer={() => setBewerkId(null)}
                  onVerwijder={() => { if (confirm("Deze rit verwijderen?")) { onDelete(r.id); setBewerkId(null); } }} />
              </div>
            ) : (
              <section key={r.id} className="rit-kaart rounded-2xl border border-border bg-card p-3 pl-5 shadow-card" style={{ "--strook": r.gevoel ? GEVOEL_KLEUR[r.gevoel] : "var(--muted-foreground)" } as React.CSSProperties}>
                <div className="flex items-start justify-between gap-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{new Date(r.datum).toLocaleDateString("nl-BE", { weekday: "short", day: "numeric" })}</p>
                  <button aria-label="Bewerken" onClick={() => setBewerkId(r.id)} className="-m-1.5 p-1.5 text-muted-foreground"><Pencil className="h-4 w-4" /></button>
                </div>
                <p className="font-display text-3xl leading-none text-card-foreground">{r.km.toFixed(1)}<span className="ml-1 text-base text-muted-foreground">km</span></p>
                <p className="mt-1 text-xs font-semibold text-muted-foreground">{fmtTijd(r.minuten)} · {snelheid(r.km, r.minuten).toFixed(1)} km/u</p>
                <div className="mt-1.5 flex items-center justify-between text-base leading-none">
                  <span aria-label={[r.weer, r.gevoel].filter(Boolean).join(", ") || undefined}>{r.weer && em(WEER, r.weer)} {r.gevoel && em(GEVOEL, r.gevoel)}</span>
                  <span className="text-[10px] font-bold text-muted-foreground">#{nummer.get(r.id)}</span>
                </div>
                {r.opmerking && <p className="mt-1.5 line-clamp-2 break-words text-xs text-foreground">{r.opmerking}</p>}
              </section>
            ))}
          </div>
        </details>
      );
    })}
  </>;
}

const tooltipStyle = { background: "var(--card)", border: "1px solid var(--border)", borderRadius: 12, color: "var(--foreground)" };

const JAAR_KLEUREN = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const maandSleutel = (jaar: number, i: number) => `${jaar}-${String(i + 1).padStart(2, "0")}`;
const somKm = (rs: Ride[]) => rs.reduce((s, r) => s + r.km, 0);

function Grafieken({ rides }: { rides: Ride[] }) {
  const huidig = new Date().getFullYear();
  // Alle jaren waarin je gereden hebt (plus het huidige), nieuwste eerst.
  const jaren = useMemo(() => [...new Set([huidig, ...rides.map((r) => +r.datum.slice(0, 4))])].sort((a, b) => b - a), [rides, huidig]);
  const jarenMetRitten = useMemo(() => [...new Set(rides.map((r) => +r.datum.slice(0, 4)))].sort((a, b) => b - a), [rides]);
  const [jaar, setJaar] = useState(huidig);
  // Welke jaren je naast elkaar legt; standaard de laatste drie.
  const [vergelijk, setVergelijk] = useState<number[] | null>(null);
  const kleur = (j: number) => JAAR_KLEUREN[Math.max(0, jaren.indexOf(j)) % JAAR_KLEUREN.length]!;
  const gekozen = (vergelijk ?? jarenMetRitten.slice(0, 3)).filter((j) => jarenMetRitten.includes(j)).sort((a, b) => a - b);
  const wissel = (j: number) => setVergelijk(gekozen.includes(j) ? gekozen.filter((x) => x !== j) : [...gekozen, j]);

  const rj = rides.filter((r) => r.datum.startsWith(String(jaar)));
  const perMaand = MAANDEN.map((m, i) => ({ m, km: Math.round(somKm(rj.filter((r) => r.datum.startsWith(maandSleutel(jaar, i))))) }));
  const vergelijking = MAANDEN.map((m, i) => {
    const rij: Record<string, string | number> = { m };
    for (const j of gekozen) rij[String(j)] = Math.round(somKm(rides.filter((r) => r.datum.startsWith(maandSleutel(j, i)))));
    return rij;
  });
  const perJaar = [...jarenMetRitten].sort((a, b) => a - b).map((j) => ({ jaar: String(j), km: Math.round(somKm(rides.filter((r) => r.datum.startsWith(String(j))))) }));
  const laatste = [...rj].sort((a, b) => a.datum.localeCompare(b.datum)).slice(-15).map((r) => ({ d: r.datum.slice(5), snelheid: +snelheid(r.km, r.minuten).toFixed(1), km: r.km }));
  const gevoel = GEVOEL.map((g) => ({ name: g.v, value: rj.filter((r) => r.gevoel === g.v).length })).filter((x) => x.value);
  if (!rides.length) return <Card><p className="text-muted-foreground">Nog geen gegevens voor grafieken.</p></Card>;
  const km = (v: unknown) => `${v} km`;
  return <>
    <Card title={`Kilometers per maand (${jaar})`}>
      <select aria-label="Jaar" className={inputCls + " mb-3"} value={jaar} onChange={(e) => setJaar(+e.target.value)}>{jaren.map((j) => <option key={j} value={j}>{j}</option>)}</select>
      <ResponsiveContainer width="100%" height={220}><BarChart data={perMaand}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="m" fontSize={11} stroke="var(--muted-foreground)" /><YAxis fontSize={11} width={35} stroke="var(--muted-foreground)" /><Tooltip contentStyle={tooltipStyle} formatter={km} /><Bar dataKey="km" name={String(jaar)} fill="var(--chart-1)" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer>
      <p className="mt-2 text-sm font-semibold text-muted-foreground">Totaal {jaar}: <span className="font-display text-xl text-foreground">{Math.round(somKm(rj))} km</span> in {rj.length} {rj.length === 1 ? "rit" : "ritten"}</p>
    </Card>
    {jarenMetRitten.length > 1 && <>
      <Card title="Maanden vergelijken">
        <p className="mb-3 text-sm text-muted-foreground">Kies de jaren die je naast elkaar wilt zien, bv. mei 2024 tegenover mei 2025.</p>
        <div className="mb-3 flex flex-wrap gap-2">
          {jarenMetRitten.map((j) => {
            const aan = gekozen.includes(j);
            return <button key={j} type="button" aria-pressed={aan} onClick={() => wissel(j)} className={`rounded-full border-2 px-4 py-1 text-sm font-bold ${aan ? "border-foreground" : "border-border text-muted-foreground"}`} style={aan ? { background: kleur(j), color: "oklch(0.2 0.02 262)" } : undefined}>{j}</button>;
          })}
        </div>
        {gekozen.length
          ? <ResponsiveContainer width="100%" height={260}><BarChart data={vergelijking}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="m" fontSize={11} stroke="var(--muted-foreground)" /><YAxis fontSize={11} width={35} stroke="var(--muted-foreground)" /><Tooltip contentStyle={tooltipStyle} formatter={km} /><Legend wrapperStyle={{ fontSize: 12 }} />{gekozen.map((j) => <Bar key={j} dataKey={String(j)} name={String(j)} fill={kleur(j)} radius={[4, 4, 0, 0]} />)}</BarChart></ResponsiveContainer>
          : <p className="text-sm text-muted-foreground">Kies minstens één jaar.</p>}
      </Card>
      <Card title="Kilometers per jaar">
        <ResponsiveContainer width="100%" height={200}><BarChart data={perJaar}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="jaar" fontSize={11} stroke="var(--muted-foreground)" /><YAxis fontSize={11} width={40} stroke="var(--muted-foreground)" /><Tooltip contentStyle={tooltipStyle} formatter={km} /><Bar dataKey="km" name="Kilometers" fill="var(--chart-1)" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer>
      </Card>
    </>}
    {laatste.length > 0 && (
      <Card title={`Snelheid (laatste ritten ${jaar})`}>
        <ResponsiveContainer width="100%" height={200}><LineChart data={laatste}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="d" fontSize={11} stroke="var(--muted-foreground)" /><YAxis fontSize={11} width={35} stroke="var(--muted-foreground)" domain={["auto", "auto"]} /><Tooltip contentStyle={tooltipStyle} /><Line dataKey="snelheid" stroke="var(--chart-2)" strokeWidth={3} dot={{ r: 4, fill: "var(--rosa)", stroke: "var(--chart-2)" }} /></LineChart></ResponsiveContainer>
      </Card>
    )}
    {gevoel.length > 0 && (
      <Card title={`Gevoel (${jaar})`}>
        <ResponsiveContainer width="100%" height={210}><PieChart><Pie data={gevoel} dataKey="value" nameKey="name" outerRadius={78} innerRadius={34} paddingAngle={2} stroke="var(--card)" label={(e) => e.name}>{gevoel.map((g) => <Cell key={g.name} fill={GEVOEL_KLEUR[g.name as Gevoel]} />)}</Pie><Tooltip contentStyle={tooltipStyle} /></PieChart></ResponsiveContainer>
      </Card>
    )}
  </>;
}

function Stat({ l, v }: { l: string; v: string }) {
  return <div className="rounded-xl bg-muted p-3"><p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{l}</p><p className="font-display text-3xl leading-tight text-foreground">{v}</p></div>;
}
function samenvat(rs: Ride[]) {
  const km = rs.reduce((s, r) => s + r.km, 0), min = rs.reduce((s, r) => s + r.minuten, 0);
  return { n: rs.length, km, min, gem: snelheid(km, min), langste: Math.max(0, ...rs.map((r) => r.km)) };
}
const datumKort = (d: string) => new Date(d).toLocaleDateString("nl-BE", { day: "numeric", month: "short", year: "numeric" });

const TRUIEN: Record<Land, { naam: string; kleur: string; banden?: string[]; bandVan?: number; bandTot?: number; bolletjes?: boolean }[]> = {
  it: [{ naam: "Roze trui", kleur: "#f4a3c1" }, { naam: "Ciclamino-trui", kleur: "#b0489f" }, { naam: "Blauwe trui", kleur: "#3f7fe0" }],
  fr: [{ naam: "Gele trui", kleur: "#ffd60a" }, { naam: "Groene trui", kleur: "#2faa5f" }, { naam: "Bolletjestrui", kleur: "#ffffff", bolletjes: true }],
  be: [
    { naam: "Kampioenstrui", kleur: "#1a1a1a", banden: ["#1a1a1a", "#fdda24", "#ef3340"] },
    { naam: "Regenboogtrui", kleur: "#ffffff", banden: ["#0085c7", "#f4c300", "#1a1a1a", "#009f3d", "#df0024"], bandVan: 22, bandTot: 36 },
    { naam: "Gele trui", kleur: "#ffd60a" },
  ],
};

function Truien({ rs, land }: { rs: Ride[]; land: Land }) {
  if (!rs.length) return null;
  const langste = rs.reduce((a, b) => (b.km > a.km ? b : a));
  const snelste = rs.reduce((a, b) => (snelheid(b.km, b.minuten) > snelheid(a.km, a.minuten) ? b : a));
  const perMaand = MAANDEN.map((m, i) => ({ m, km: rs.filter((r) => r.datum.slice(5, 7) === String(i + 1).padStart(2, "0")).reduce((s, r) => s + r.km, 0) }));
  const bergkoning = perMaand.reduce((a, b) => (b.km > a.km ? b : a));
  const rij = "flex items-center gap-3 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0";
  const kop = "text-xs font-bold uppercase tracking-wider text-muted-foreground";
  const klein = "text-sm font-semibold not-italic text-muted-foreground";
  const [t1, t2, t3] = TRUIEN[land];
  return (
    <Card title="Truien">
      <div>
        <div className={rij}><Trui {...t1!} className="h-12 w-12 shrink-0" /><div><p className={kop}>{t1!.naam} · langste rit</p><p className="font-display text-2xl leading-tight">{langste.km.toFixed(1)} km <span className={klein}>{datumKort(langste.datum)}</span></p></div></div>
        <div className={rij}><Trui {...t2!} className="h-12 w-12 shrink-0" /><div><p className={kop}>{t2!.naam} · snelste rit</p><p className="font-display text-2xl leading-tight">{snelheid(snelste.km, snelste.minuten).toFixed(1)} km/u <span className={klein}>{datumKort(snelste.datum)}</span></p></div></div>
        <div className={rij}><Trui {...t3!} className="h-12 w-12 shrink-0" /><div><p className={kop}>{t3!.naam} · beste maand</p><p className="font-display text-2xl leading-tight">{bergkoning.km.toFixed(0)} km <span className={klein}>in {bergkoning.m}</span></p></div></div>
      </div>
    </Card>
  );
}

/** Je kilometers afgezet tegen de klassiekers van het gekozen land. */
function Klassiekers({ km, jaar, land }: { km: number; jaar: number; land: Land }) {
  if (km <= 0) return null;
  const fmt = (x: number) => x.toFixed(1).replace(".", ",");
  return (
    <Card title="Klassiekers">
      <p className="mb-3 text-sm text-muted-foreground">Je <b className="text-foreground">{Math.round(km)} km</b> in {jaar} is goed voor:</p>
      <div>
        {KLASSIEKERS[land].map((k) => (
          <div key={k.naam} className="flex items-center justify-between gap-3 border-t border-border py-3 first:border-t-0 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <p className="font-display text-xl leading-tight">{k.naam}</p>
              <p className="text-xs text-muted-foreground">{k.bijnaam} · {k.km} km</p>
            </div>
            <p className="font-display shrink-0 text-3xl leading-none">{fmt(km / k.km)}<span className="ml-0.5 text-lg text-muted-foreground">×</span></p>
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Afstanden van de edities 2026 (mannen).</p>
    </Card>
  );
}

/** Alle jaren onder elkaar, zodat je ze snel kunt vergelijken. */
function Jaarvergelijking({ rides }: { rides: Ride[] }) {
  const jaren = [...new Set(rides.map((r) => +r.datum.slice(0, 4)))].sort((a, b) => b - a);
  if (jaren.length < 2) return null;
  return (
    <Card title="Jaren vergelijken">
      <table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase tracking-wider text-muted-foreground"><th className="py-1">Jaar</th><th>Ritten</th><th>km</th><th>Tijd</th><th>km/u</th></tr></thead>
        <tbody>{jaren.map((j) => { const x = samenvat(rides.filter((r) => r.datum.startsWith(String(j)))); return (
          <tr key={j} className="border-t border-border text-foreground"><td className="py-2 font-bold">{j}</td><td>{x.n}</td><td>{x.km.toFixed(0)}</td><td>{fmtTijd(x.min)}</td><td>{x.gem.toFixed(1)}</td></tr>); })}</tbody></table>
    </Card>
  );
}

function Overzicht({ rides, land }: { rides: Ride[]; land: Land }) {
  const jaren = useMemo(() => [...new Set([new Date().getFullYear(), ...rides.map((r) => +r.datum.slice(0, 4))])].sort((a, b) => b - a), [rides]);
  const [jaar, setJaar] = useState(jaren[0]!);
  const rj = rides.filter((r) => r.datum.startsWith(String(jaar)));
  const s = samenvat(rj);
  return <>
    <Card title="Jaaroverzicht">
      <select className={inputCls + " mb-3"} value={jaar} onChange={(e) => setJaar(+e.target.value)}>{jaren.map((j) => <option key={j}>{j}</option>)}</select>
      <div className="grid grid-cols-2 gap-2">
        <Stat l="Ritten" v={String(s.n)} /><Stat l="Kilometers" v={s.km.toFixed(0)} />
        <Stat l="Tijd" v={fmtTijd(s.min)} /><Stat l="Gem. snelheid" v={`${s.gem.toFixed(1)} km/u`} />
        <Stat l="Langste rit" v={`${s.langste.toFixed(1)} km`} /><Stat l="Gem. per rit" v={`${s.n ? (s.km / s.n).toFixed(1) : 0} km`} />
      </div>
    </Card>
    <Truien rs={rj} land={land} />
    <Klassiekers km={s.km} jaar={jaar} land={land} />
    <Card title="Per maand">
      <table className="w-full text-sm"><thead><tr className="text-left text-xs uppercase tracking-wider text-muted-foreground"><th className="py-1">Maand</th><th>Ritten</th><th>km</th><th>Tijd</th><th>km/u</th></tr></thead>
        <tbody>{MAANDEN.map((m, i) => { const x = samenvat(rj.filter((r) => r.datum.slice(5, 7) === String(i + 1).padStart(2, "0"))); return (
          <tr key={m} className={`border-t border-border ${x.n ? "text-foreground" : "text-muted-foreground"}`}><td className="py-2 font-bold uppercase">{m}</td><td>{x.n}</td><td>{x.km.toFixed(0)}</td><td>{x.n ? fmtTijd(x.min) : "–"}</td><td>{x.n ? x.gem.toFixed(1) : "–"}</td></tr>); })}</tbody></table>
    </Card>
    <Jaarvergelijking rides={rides} />
  </>;
}

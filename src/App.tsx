import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, AlertTriangle, ArrowUpRight, BadgeCheck,
  BarChart3, ChevronDown, ChevronRight, CircleHelp, Clock3, Command, Database,
  Download, Eye, Fingerprint, Globe2, LayoutDashboard, LockKeyhole, Menu, Network,
  Plus, Radio, RefreshCw,   Search, Shield, ShieldCheck,
  SlidersHorizontal, Sparkles, Target, Trash2, Users, X,
} from "lucide-react";

const TrafficChart = lazy(() => import("./TrafficChart"));

type Page =
  | "overview"
  | "lookup"
  | "investigations"
  | "visitor-analytics"
  | "visitor-history"
  | "privacy"
  | "integrations"
  | "activity";

type User = { id: string; email: string; role: "super_admin" | "admin" | "analyst" | "viewer" };
type Dashboard = {
  visitors?: { total: number; today: number; active: number };
  investigations?: { total: number };
  monitors?: { total: number };
  users?: { total: number | null };
  recentEvents?: Array<{ id: string; action: string; target_type: string; target_id?: string | null; created_at: string }>;
  countries?: Array<{ label: string; value: number }>;
  pages?: Array<{ label: string; value: number }>;
  timeline?: Array<{ time: string; visits: number }>;
};
type Lookup = {
  ip: string; version: string; country: string | null; region: string | null; city: string | null;
  coordinates: [number, number] | null; isp: string | null; asn: string | null;
  organization: string | null; rdapHandle: string | null; hosting: boolean | null; vpnOrProxy: boolean | null;
  reputation: number | null; reverseDns: string | null; dataSource: string; lastUpdated: string;
  notice: string;
};
type Investigation = {
  id: string; ip_address: string; notes: string; created_at: string; created_by: string;
};
type Visitor = {
  id: string; public_ip: string | null; country: string | null; region: string | null; city: string | null;
  network_org: string | null; browser: string | null; operating_system: string | null; device: string | null;
  first_seen: string; last_seen: string; visit_count: number; pages: string | null; referrer: string | null;
};

const navigation: Array<{ group: string; items: Array<{ id: Page; label: string; icon: typeof LayoutDashboard }> }> = [
  { group: "Workspace", items: [{ id: "overview", label: "Command center", icon: LayoutDashboard }] },
  { group: "IP Intelligence", items: [
    { id: "lookup", label: "IP lookup", icon: Search },
    { id: "investigations", label: "Investigations", icon: Fingerprint },
  ] },
  { group: "Visitor Intelligence", items: [
    { id: "visitor-analytics", label: "Analytics overview", icon: BarChart3 },
    { id: "visitor-history", label: "Visitor history", icon: Eye },
  ] },
  { group: "Administration", items: [
    { id: "integrations", label: "Integrations", icon: Network },
    { id: "privacy", label: "Privacy & retention", icon: LockKeyhole },
    { id: "activity", label: "System activity", icon: Activity },
  ] },
];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Request failed (${response.status})`);
  }
  if (response.headers.get("content-type")?.includes("text/csv")) {
    return response.blob() as Promise<T>;
  }
  return response.json() as Promise<T>;
}

function formatTime(value?: string): string {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function EmptyState({ icon: Icon = Database, title, detail }: {
  icon?: typeof Database; title: string; detail: string;
}) {
  return <div className="empty-state"><span className="empty-icon"><Icon size={20} /></span><strong>{title}</strong><p>{detail}</p></div>;
}

function App() {
  const [page, setPage] = useState<Page>("overview");
  const [user, setUser] = useState<User | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard>({});
  const [lookupIp, setLookupIp] = useState("");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [investigations, setInvestigations] = useState<Investigation[]>([]);
  const [visitors, setVisitors] = useState<Visitor[]>([]);
  const [search, setSearch] = useState("");
  const [country, setCountry] = useState("");
  const [privacy, setPrivacy] = useState<{ retention_days: number; collect_ip: number } | null>(null);
  const [integrations, setIntegrations] = useState<Array<{ provider: string; configured: number; status: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mobileNav, setMobileNav] = useState(false);
  const [consent, setConsent] = useState(() => localStorage.getItem("nexus-analytics-consent"));

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const current = await api<User>("/api/me");
      setUser(current);
      if (page === "overview" || page === "visitor-analytics" || page === "activity") {
        setDashboard(await api<Dashboard>("/api/dashboard"));
      } else if (page === "investigations") {
        setInvestigations((await api<{ investigations: Investigation[] }>("/api/investigations")).investigations);
      } else if (page === "visitor-history") {
        const params = new URLSearchParams();
        if (search) params.set("q", search);
        if (country) params.set("country", country);
        setVisitors((await api<{ visitors: Visitor[] }>(`/api/visitors?${params}`)).visitors);
      } else if (page === "privacy") {
        setPrivacy((await api<{ settings: { retention_days: number; collect_ip: number } }>("/api/privacy")).settings);
      } else if (page === "integrations") {
        setIntegrations((await api<{ integrations: typeof integrations }>("/api/integrations")).integrations);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load NEXUS data");
    } finally {
      setLoading(false);
    }
  }, [country, page, search]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (consent !== "accepted") return;
    const visitorKey = sessionStorage.getItem("nexus-visitor-key") ?? crypto.randomUUID();
    sessionStorage.setItem("nexus-visitor-key", visitorKey);
    void fetch("/api/visitor/collect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        consent: true,
        visitorKey,
        page: window.location.pathname,
        referrer: document.referrer ? new URL(document.referrer).origin : "",
      }),
    });
  }, [consent, page]);

  const pageTitle = useMemo(() =>
    navigation.flatMap((group) => group.items).find((item) => item.id === page)?.label ?? "Command center",
  [page]);

  async function submitLookup(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(""); setLookup(null);
    try { setLookup(await api<Lookup>("/api/ip/lookup", { method: "POST", body: JSON.stringify({ ip: lookupIp }) })); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Lookup failed"); }
    finally { setBusy(false); }
  }

  async function saveInvestigation() {
    if (!lookup) return;
    const notes = window.prompt("Add an investigation note (optional):", "") ?? "";
    setBusy(true); setError("");
    try {
      await api("/api/investigations", { method: "POST", body: JSON.stringify({ ip: lookup.ip, notes }) });
      setNotice("Investigation saved to your workspace.");
      setPage("investigations");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to save investigation"); }
    finally { setBusy(false); }
  }

  async function deleteVisitor(id: string) {
    if (!window.confirm("Delete this visitor record and its page history?")) return;
    try {
      await api(`/api/visitors/${id}`, { method: "DELETE" });
      setVisitors((items) => items.filter((item) => item.id !== id));
      setNotice("Visitor record deleted.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to delete record"); }
  }

  async function savePrivacy(event: React.FormEvent) {
    event.preventDefault();
    if (!privacy) return;
    try {
      await api("/api/privacy", {
        method: "PUT",
        body: JSON.stringify({ retentionDays: Number(privacy.retention_days), collectIp: Boolean(privacy.collect_ip) }),
      });
      setNotice("Privacy settings saved.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Unable to save settings"); }
  }

  async function exportVisitors() {
    try {
      const blob = await api<Blob>("/api/export/visitors");
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "nexus-visitors.csv";
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Export failed"); }
  }

  async function changeConsent(value: string) {
    const visitorKey = value === "declined" ? sessionStorage.getItem("nexus-visitor-key") : null;
    if (value) localStorage.setItem("nexus-analytics-consent", value);
    else localStorage.removeItem("nexus-analytics-consent");
    setConsent(value);
    try {
      if (value === "declined" && visitorKey) {
        await api("/api/visitor/withdraw", {
          method: "POST",
          body: JSON.stringify({ visitorKey }),
        });
        sessionStorage.removeItem("nexus-visitor-key");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to update analytics preference");
    }
  }

  function choosePage(target: Page) {
    setPage(target); setMobileNav(false); setError(""); setNotice("");
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? "sidebar-open" : ""}`}>
        <div className="brand-row">
          <div className="brand-mark"><Command size={19} strokeWidth={2.2} /></div>
          <div><div className="brand-name">NEXUS</div><div className="brand-sub">INTELLIGENCE PLATFORM</div></div>
          <button className="icon-btn mobile-close" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X size={17} /></button>
        </div>
        <div className="workspace-switch"><span className="workspace-avatar">N</span><span className="workspace-name">Nexus Workspace<small>Enterprise · Main</small></span><ChevronDown size={15} /></div>
        <nav className="side-nav">
          {navigation.map((group) => <div className="nav-group" key={group.group}>
            <div className="nav-heading">{group.group}</div>
            {group.items.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => choosePage(id)} className={`nav-item ${page === id ? "active" : ""}`}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>{id === "lookup" && <span className="nav-live-dot" />}
            </button>)}
          </div>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-status"><span>NEXUS WORKSPACE</span><span className="status-region">EDGE API</span></div>
          <div className="profile-card">
            <div className="profile-avatar">{user?.email?.slice(0, 1).toUpperCase() ?? "?"}</div>
            <div className="profile-copy"><strong>{user?.email ?? "Authenticating…"}</strong><small>{user?.role?.replace("_", " ") ?? "Secure access"}</small></div>
            <ShieldCheck size={17} className="profile-check" />
          </div>
        </div>
      </aside>
      {mobileNav && <button className="scrim" onClick={() => setMobileNav(false)} aria-label="Close menu" />}
      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-btn mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu size={19} /></button><div className="breadcrumb">NEXUS <ChevronRight size={13} /> <span>{pageTitle}</span></div></div>
          <div className="topbar-actions"><div className="secure-label"><span className="status-dot" /> SECURE SESSION</div><button className="icon-btn" title="Refresh data" onClick={() => void load()}><RefreshCw size={16} /></button><div className="top-avatar">{user?.email?.slice(0, 1).toUpperCase() ?? "?"}</div></div>
        </header>
        <div className="content">
          {error && <div className="alert alert-error"><AlertTriangle size={17} /><span>{error === "Authentication required" ? "Sign in through your organization’s Cloudflare Access identity provider to continue." : error}</span><button onClick={() => setError("")}><X size={15} /></button></div>}
          {notice && <div className="alert alert-success"><BadgeCheck size={17} /><span>{notice}</span><button onClick={() => setNotice("")}><X size={15} /></button></div>}
          {loading && !user && <div className="loading-bar"><span /></div>}
          {page === "overview" && <Overview dashboard={dashboard} loading={loading} onNavigate={choosePage} />}
          {page === "lookup" && <section>
            <PageHeading eyebrow="IP INTELLIGENCE / ENRICHMENT" title="Public IP lookup" detail="Review public registration records and available network intelligence for an IP address." />
            <div className="lookup-search panel">
              <span className="search-icon"><Globe2 size={19} /></span>
              <form onSubmit={submitLookup}><input value={lookupIp} onChange={(event) => setLookupIp(event.target.value)} placeholder="Enter a public IPv4 or IPv6 address" aria-label="Public IP address" /><button className="button button-primary" disabled={busy || !lookupIp.trim()}>{busy ? <><RefreshCw className="spin" size={15} /> Checking</> : <><Search size={16} /> Analyze IP</>}</button></form>
            </div>
            <div className="notice-strip"><Shield size={17} /><span>Only public addresses are queried. Coordinates, precise location, identity, and reputation are never inferred from an IP address.</span></div>
            {lookup && <LookupResult result={lookup} onSave={() => void saveInvestigation()} busy={busy} />}
            {!lookup && <div className="lookup-empty"><div className="radar"><div /><span><Globe2 size={27} /></span></div><strong>Ready for a new analysis</strong><p>Enter a public IP address to retrieve registry-published network details.</p><div className="source-chips"><span>RDAP</span><span>Network registration</span><span>No fabricated scores</span></div></div>}
          </section>}
          {page === "investigations" && <section>
            <PageHeading eyebrow="IP INTELLIGENCE / WORKSPACE" title="Investigations" detail="Saved public IP research, notes, and investigation history." action={<button className="button button-primary" onClick={() => choosePage("lookup")}><Plus size={16} /> New investigation</button>} />
            <div className="panel table-panel"><div className="panel-heading"><div><h3>Investigation records</h3><span>{investigations.length} saved records</span></div><button className="icon-btn" onClick={() => void load()} aria-label="Refresh"><RefreshCw size={16} /></button></div>
              {investigations.length ? <div className="table-scroll"><table><thead><tr><th>IP address</th><th>Notes</th><th>Created by</th><th>Created</th></tr></thead><tbody>{investigations.map((item) => <tr key={item.id}><td className="mono">{item.ip_address}</td><td>{item.notes || "—"}</td><td>{item.created_by}</td><td>{formatTime(item.created_at)}</td></tr>)}</tbody></table></div> : <EmptyState icon={Fingerprint} title="No investigations yet" detail="Run an IP lookup and save it to start your investigation workspace." />}</div>
          </section>}
          {page === "visitor-analytics" && <VisitorAnalytics dashboard={dashboard} loading={loading} consent={consent} onConsent={(value) => void changeConsent(value)} />}
          {page === "visitor-history" && <section>
            <PageHeading eyebrow="VISITOR INTELLIGENCE / RECORDS" title="Visitor history" detail="Consent-based records only. Identifiable visitor records are restricted to administrators." action={<button className="button button-secondary" onClick={() => void exportVisitors()}><Download size={16} /> Export CSV</button>} />
            <div className="filters-row panel"><div className="filter-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search IP, city, or visitor ID" /></div><div className="filter-search country-filter"><Globe2 size={16} /><input value={country} onChange={(event) => setCountry(event.target.value)} placeholder="Country code (e.g. US)" /></div><button className="button button-quiet" onClick={() => { setSearch(""); setCountry(""); }}><SlidersHorizontal size={15} /> Clear</button><span className="record-count">{visitors.length} records</span></div>
            <div className="panel table-panel"><div className="table-scroll"><table><thead><tr><th>Visitor / IP</th><th>Approx. location</th><th>Browser / device</th><th>First visit</th><th>Last seen</th><th>Visits</th><th /></tr></thead><tbody>{visitors.map((visitor) => <tr key={visitor.id}><td><span className="visitor-id">{visitor.public_ip ?? "IP not retained"}</span><small className="sub-cell">{visitor.id.slice(0, 8)}</small></td><td>{[visitor.city, visitor.region, visitor.country].filter(Boolean).join(", ") || "Unknown"}</td><td>{visitor.browser ?? "—"} · {visitor.device ?? "—"}</td><td>{formatTime(visitor.first_seen)}</td><td>{formatTime(visitor.last_seen)}</td><td>{visitor.visit_count}</td><td><button className="icon-btn danger-quiet" onClick={() => void deleteVisitor(visitor.id)} aria-label="Delete visitor"><Trash2 size={15} /></button></td></tr>)}</tbody></table></div>{!visitors.length && <EmptyState icon={Eye} title="No visitor records" detail="Visitors who decline analytics are never recorded. Consented records appear here." />}</div>
          </section>}
          {page === "privacy" && <PrivacyPage privacy={privacy} setPrivacy={setPrivacy} onSave={(event) => void savePrivacy(event)} consent={consent} setConsent={(value) => void changeConsent(value)} />}
          {page === "integrations" && <section>
            <PageHeading eyebrow="ADMINISTRATION / DATA SOURCES" title="Integrations" detail="Provider status is reported honestly. Integrations are inactive until configured and verified." />
            <div className="integration-grid">{integrations.map((integration) => <div className="panel integration-card" key={integration.provider}><div className="integration-top"><span className="integration-icon"><Network size={18} /></span><span className={`integration-status ${integration.configured ? "configured" : ""}`}><i />{integration.configured ? integration.status : "Not configured"}</span></div><h3>{integration.provider.toUpperCase()}</h3><p>{integration.provider === "rdap" ? "Public IP registration lookup" : integration.provider === "ipinfo" ? "Approximate geolocation and network metadata" : integration.provider === "abuseipdb" ? "Community abuse reports and confidence scores" : "Threat intelligence reputation lookup"}</p><div className="integration-foot"><span>Server-side credentials only</span><LockKeyhole size={14} /></div></div>)}</div>
            <div className="notice-strip"><CircleHelp size={17} /><span>API credentials are intentionally not configurable in this interface yet. Add them as Cloudflare Worker secrets only after reviewing provider terms and testing the integration.</span></div>
          </section>}
          {page === "activity" && <section>
            <PageHeading eyebrow="ADMINISTRATION / GOVERNANCE" title="System activity" detail="Recent actions performed in this workspace. Activity records are written server-side." />
            <div className="panel table-panel"><div className="panel-heading"><div><h3>Audit events</h3><span>{dashboard.recentEvents?.length ?? 0} most recent events</span></div></div>{dashboard.recentEvents?.length ? <div className="table-scroll"><table><thead><tr><th>Action</th><th>Object</th><th>Reference</th><th>Time</th></tr></thead><tbody>{dashboard.recentEvents.map((event) => <tr key={event.id}><td><span className="event-mark"><Activity size={14} /></span>{event.action}</td><td>{event.target_type}</td><td className="mono">{event.target_id ?? "—"}</td><td>{formatTime(event.created_at)}</td></tr>)}</tbody></table></div> : <EmptyState icon={Activity} title="No system events" detail="Actions will appear here as users interact with IP investigations and visitor records." />}</div>
          </section>}
        </div>
        <footer className="page-footer"><span>© {new Date().getFullYear()} NEXUS Intelligence</span><span><span className="status-dot" /> Data updates on request · consent-first analytics</span><span>v0.1.0</span></footer>
      </main>
      {!consent && <div className="consent-banner"><div className="consent-copy"><span className="consent-icon"><ShieldCheck size={19} /></span><div><strong>Analytics are optional</strong><p>If you accept, NEXUS records your page visit, browser/device category, approximate network location, and public IP address (depending on retention settings). Declining means no analytics request is sent.</p></div></div><div className="consent-actions"><button className="button button-quiet" onClick={() => void changeConsent("declined")}>Decline</button><button className="button button-primary" onClick={() => void changeConsent("accepted")}>Accept analytics</button></div></div>}
    </div>
  );
}

function PageHeading({ eyebrow, title, detail, action }: { eyebrow: string; title: string; detail: string; action?: React.ReactNode }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{detail}</p></div>{action}</div>;
}

function Overview({ dashboard, loading, onNavigate }: { dashboard: Dashboard; loading: boolean; onNavigate: (page: Page) => void }) {
  const visitors = dashboard.visitors;
  const maxCountry = Math.max(1, ...(dashboard.countries ?? []).map((item) => item.value));
  const stats = [
    { label: "Consent-based visits", value: visitors?.total, icon: Eye, meta: "All retained records", tone: "cyan" },
    { label: "Active sessions", value: visitors?.active, icon: Radio, meta: "Seen in last 15 minutes", tone: "green" },
    { label: "IP investigations", value: dashboard.investigations?.total, icon: Fingerprint, meta: "Saved research", tone: "blue" },
    { label: "Monitoring targets", value: dashboard.monitors?.total, icon: Target, meta: "Configured targets", tone: "purple" },
  ];
  return <section>
    <PageHeading eyebrow={`${new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }).toUpperCase()} · OPERATIONS`} title="Command center" detail="A current view of your authorized network intelligence workspace." action={<div className="live-indicator"><i /> WORKSPACE</div>} />
    <div className="welcome-strip"><div className="welcome-icon"><Sparkles size={20} /></div><div><strong>Good to see you in NEXUS</strong><span>Every metric below comes from your workspace database. Empty states mean there is no recorded data yet.</span></div><button onClick={() => onNavigate("lookup")}>Start IP research <ArrowUpRight size={15} /></button></div>
    <div className="stats-grid">{stats.map(({ label, value, icon: Icon, meta, tone }) => <div className="stat-card panel" key={label}><div className="stat-head"><span>{label}</span><span className={`stat-icon ${tone}`}><Icon size={17} /></span></div><div className="stat-value">{loading ? <span className="skeleton" /> : (value ?? 0).toLocaleString()}</div><div className="stat-meta"><span className="stat-meta-dot" />{meta}</div></div>)}</div>
    <div className="overview-grid">
      <div className="panel traffic-panel"><div className="panel-heading"><div><h3>Visitor activity</h3><span>Hourly consented page visits · last 24 hours</span></div><div className="chart-legend"><i /> Page visits</div></div><div className="chart-wrap"><Suspense fallback={<div className="chart-placeholder" />}>{dashboard.timeline?.length ? <TrafficChart data={dashboard.timeline} gradientId="visitFill" /> : <EmptyState icon={BarChart3} title="No visits to chart" detail="Hourly activity will appear after consented page views are recorded." />}</Suspense></div><div className="chart-note"><span>Last 24 hours</span><strong>{dashboard.timeline?.reduce((total, item) => total + item.visits, 0) ?? 0}</strong></div></div>
      <div className="panel quick-panel"><div className="panel-heading"><div><h3>Quick actions</h3><span>Common workflows</span></div><Command size={17} className="muted-icon" /></div>
        <button className="quick-action" onClick={() => onNavigate("lookup")}><span className="quick-icon cyan-bg"><Search size={17} /></span><span><strong>Analyze a public IP</strong><small>RDAP registration lookup</small></span><ChevronRight size={16} /></button>
        <button className="quick-action" onClick={() => onNavigate("investigations")}><span className="quick-icon purple-bg"><Fingerprint size={17} /></span><span><strong>Open investigations</strong><small>{dashboard.investigations?.total ?? 0} saved records</small></span><ChevronRight size={16} /></button>
        <button className="quick-action" onClick={() => onNavigate("visitor-analytics")}><span className="quick-icon green-bg"><BarChart3 size={17} /></span><span><strong>Visitor intelligence</strong><small>Consent-first analytics</small></span><ChevronRight size={16} /></button>
      </div>
    </div>
    <div className="overview-lower">
      <div className="panel lower-panel"><div className="panel-heading"><div><h3>Top countries</h3><span>Consented visitors · retained records</span></div><Globe2 size={17} className="muted-icon" /></div>{dashboard.countries?.length ? dashboard.countries.map((row) => <div className="rank-row" key={row.label}><span className="country-symbol">{row.label === "Unknown" ? "◎" : row.label.slice(0, 2).toUpperCase()}</span><span className="rank-label">{row.label}</span><div className="rank-track"><i style={{ width: `${Math.min(100, row.value / maxCountry * 100)}%` }} /></div><strong>{row.value}</strong></div>) : <EmptyState icon={Globe2} title="No location data yet" detail="Country totals appear after consented visitors arrive." />}</div>
      <div className="panel lower-panel"><div className="panel-heading"><div><h3>Recent activity</h3><span>Workspace audit trail</span></div><button className="text-button" onClick={() => onNavigate("activity")}>View all <ArrowUpRight size={14} /></button></div>{dashboard.recentEvents?.length ? dashboard.recentEvents.slice(0, 4).map((event) => <div className="activity-row" key={event.id}><span className="activity-icon"><Activity size={14} /></span><span><strong>{event.action}</strong><small>{event.target_type}</small></span><time>{formatTime(event.created_at)}</time></div>) : <EmptyState icon={Activity} title="Nothing to report" detail="Audited system activity will appear here." />}</div>
    </div>
    <div className="coverage-note"><ShieldCheck size={16} /><span>IP registration data does not identify a person or establish their physical location.</span><span className="coverage-source">DATA INTEGRITY · VERIFIED SOURCES ONLY</span></div>
  </section>;
}

function LookupResult({ result, onSave, busy }: { result: Lookup; onSave: () => void; busy: boolean }) {
  const details = [
    ["Registry country", result.country], ["Region", result.region], ["City", result.city],
    ["ISP / network", result.isp], ["ASN", result.asn], ["RDAP handle", result.rdapHandle],
    ["Reverse DNS", result.reverseDns], ["Hosting indicator", result.hosting === null ? null : result.hosting ? "Yes" : "No"],
    ["VPN / proxy", result.vpnOrProxy === null ? null : result.vpnOrProxy ? "Yes" : "No"],
  ];
  return <div className="result-layout">
    <div className="panel result-main"><div className="result-title"><span className="result-emblem"><Network size={20} /></span><div><span className="eyebrow">PUBLIC NETWORK RECORD</span><h2>{result.ip}</h2></div><span className="ip-version">{result.version}</span></div>
      <div className="result-grid">{details.map(([label, value]) => <div className="result-cell" key={label}><span>{label}</span><strong>{value ?? "Not provided by source"}</strong></div>)}</div>
      <div className="source-disclaimer"><AlertTriangle size={16} /><span>{result.notice}</span></div>
      <div className="result-actions"><button className="button button-primary" onClick={onSave} disabled={busy}><Plus size={16} /> Save investigation</button><span>Source: {result.dataSource} · Updated {formatTime(result.lastUpdated)}</span></div>
    </div>
    <div className="panel map-panel"><div className="panel-heading"><div><h3>IP registry coverage</h3><span>Registration metadata only</span></div><Globe2 size={17} className="muted-icon" /></div><div className="map-visual"><div className="map-grid" /><div className="map-orbit orbit-one" /><div className="map-orbit orbit-two" /><div className="map-disclaimer">No coordinates supplied<br />No location plotted</div><div className="map-no-location"><Globe2 size={19} /><span>{result.country ? `Registry country · ${result.country}` : "Location data unavailable"}</span></div></div><div className="map-legend"><i /> Registry country only <span>·</span> Not physical location</div></div>
  </div>;
}

function VisitorAnalytics({ dashboard, loading, consent, onConsent }: { dashboard: Dashboard; loading: boolean; consent: string | null; onConsent: (value: string) => void }) {
  const visit = dashboard.visitors;
  return <section>
    <PageHeading eyebrow="VISITOR INTELLIGENCE / CONSENTED TRAFFIC" title="Visitor analytics" detail="Aggregate reporting for visitors who explicitly accept the analytics notice." action={<span className="live-indicator"><i /> REFRESHED ON REQUEST</span>} />
    <div className="notice-strip"><ShieldCheck size={17} /><span>Visitors who decline are not tracked. IP-based geography is approximate, and IP addresses never establish personal identity.</span></div>
    <div className="stats-grid visitor-stats">{[
      { label: "Consented sessions", value: visit?.total, icon: Users, tone: "cyan", meta: "Currently retained" },
      { label: "Today", value: visit?.today, icon: Activity, tone: "green", meta: "Last 24 hours" },
      { label: "Active sessions", value: visit?.active, icon: Radio, tone: "blue", meta: "Seen in 15 minutes" },
      { label: "This week", value: "—", icon: Clock3, tone: "purple", meta: "Period reporting not configured" },
    ].map(({ label, value, icon: Icon, tone, meta }) => <div className="stat-card panel" key={label}><div className="stat-head"><span>{label}</span><span className={`stat-icon ${tone}`}><Icon size={17} /></span></div><div className="stat-value">{loading ? <span className="skeleton" /> : typeof value === "number" ? value.toLocaleString() : value}</div><div className="stat-meta"><span className="stat-meta-dot" />{meta}</div></div>)}</div>
    <div className="overview-grid visitor-overview">
      <div className="panel traffic-panel"><div className="panel-heading"><div><h3>Visit timeline</h3><span>Hourly overview · last 24 hours</span></div><div className="chart-legend"><i /> Visits</div></div><div className="chart-wrap"><Suspense fallback={<div className="chart-placeholder" />}>{dashboard.timeline?.length ? <TrafficChart data={dashboard.timeline} gradientId="visitFillTwo" /> : <EmptyState icon={BarChart3} title="No visits to chart" detail="Hourly activity will appear after consented page views are recorded." />}</Suspense></div></div>
      <div className="panel quick-panel"><div className="panel-heading"><div><h3>Consent status</h3><span>This browser</span></div><Shield size={17} className="muted-icon" /></div><div className="consent-status-card"><span className={`consent-status-icon ${consent === "accepted" ? "accepted" : "declined"}`}><ShieldCheck size={18} /></span><strong>{consent === "accepted" ? "Analytics accepted" : consent === "declined" ? "Analytics declined" : "No choice recorded"}</strong><p>{consent === "accepted" ? "This browser sends consented page-view events." : "This browser does not send analytics events."}</p><button className="button button-secondary" onClick={() => onConsent("")}>Change preference</button></div></div>
    </div>
  </section>;
}

function PrivacyPage({ privacy, setPrivacy, onSave, consent, setConsent }: {
  privacy: { retention_days: number; collect_ip: number } | null;
  setPrivacy: (value: { retention_days: number; collect_ip: number } | null) => void;
  onSave: (event: React.FormEvent) => void;
  consent: string | null;
  setConsent: (value: string) => void;
}) {
  return <section>
    <PageHeading eyebrow="ADMINISTRATION / PRIVACY CONTROLS" title="Privacy & retention" detail="Configure how long consented visitor records are retained and whether public IPs are stored." />
    <div className="privacy-layout">
      <form className="panel privacy-panel" onSubmit={onSave}><div className="panel-heading"><div><h3>Retention policy</h3><span>Changes require super-administrator access</span></div><LockKeyhole size={17} className="muted-icon" /></div>
        <label className="field-label">Visitor record retention<span>Records older than this period are automatically deleted.</span></label>
        <div className="input-with-suffix"><input type="number" min="1" max="365" value={privacy?.retention_days ?? 30} onChange={(event) => setPrivacy({ retention_days: Number(event.target.value), collect_ip: privacy?.collect_ip ?? 1 })} /><span>days</span></div>
        <div className="setting-divider" />
        <label className="toggle-row"><span><strong>Retain public IP address</strong><small>Stored only for visitors who explicitly opt in.</small></span><input type="checkbox" checked={Boolean(privacy?.collect_ip)} onChange={(event) => setPrivacy({ retention_days: privacy?.retention_days ?? 30, collect_ip: event.target.checked ? 1 : 0 })} /><i /></label>
        <div className="setting-divider" />
        <button className="button button-primary" type="submit">Save privacy settings</button>
      </form>
      <div className="panel privacy-panel consent-preferences"><div className="panel-heading"><div><h3>Your analytics preference</h3><span>Applies to this browser only</span></div><Eye size={17} className="muted-icon" /></div><p className="privacy-blurb">Consent is optional and can be changed at any time. Declining prevents analytics requests from being sent by this application. Withdrawing deletes this tab’s current visitor record.</p><div className="preference-options"><button className={`preference-choice ${consent === "accepted" ? "selected" : ""}`} onClick={() => setConsent("accepted")}><span className="choice-radio" /><span><strong>Accept analytics</strong><small>Allow disclosed, consent-based visit measurement.</small></span></button><button className={`preference-choice ${consent === "declined" ? "selected" : ""}`} onClick={() => setConsent("declined")}><span className="choice-radio" /><span><strong>Decline analytics</strong><small>No visit information is sent to the analytics endpoint.</small></span></button></div></div>
    </div>
    <div className="coverage-note"><ShieldCheck size={16} /><span>Visitor records use Cloudflare request metadata. Location is approximate and may be unavailable or inaccurate.</span></div>
  </section>;
}

export default App;

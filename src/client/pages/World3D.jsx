import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Cuboid,
  List,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  RotateCcw,
  Sparkles,
  StickyNote,
  Trophy,
  X,
} from "lucide-react";
import { money, plainDate, relativeTime } from "../api.js";
import { useResource } from "../hooks.js";
import { Button, ErrorState, IconButton, LoadingState, Tag } from "../components/UI.jsx";
import SceneCanvas from "../components/SceneCanvas.jsx";

const STAGE_TONES = {
  "New Lead": "blue",
  Contacted: "purple",
  Qualified: "teal",
  Proposal: "orange",
  Won: "green",
  Lost: "neutral",
};

const SOURCE_LABELS = {
  website: "Website",
  phone: "Phone call",
  referral: "Referral",
  walk_in: "Walk-in",
  other: "Other",
};

const KIND_LABELS = {
  pool: "Pool & Spa",
  turf: "Turf & Yard",
  van: "Service Fleet",
  office: "Agency Office",
  house: "Residence",
};

const CHANNEL_ICONS = {
  call: Phone,
  email: Mail,
  sms: MessageSquare,
  visit: MapPin,
  note: StickyNote,
};

export default function World3D({
  navigate,
  standaloneDemo = false,
  initialData = null,
}) {
  const resource = useResource(initialData ? null : "/scene");
  const data = initialData || resource.data;
  const loading = initialData ? false : resource.loading;
  const error = initialData ? null : resource.error;
  const reload = resource.reload;

  if (loading) return <LoadingState label="Building 3D pipeline world" />;
  if (error || !data) {
    return (
      <ErrorState
        error={error || { message: "Could not load 3D scene data." }}
        retry={reload}
      />
    );
  }

  return (
    <World3DView
      data={data}
      navigate={navigate}
      standaloneDemo={standaloneDemo}
      onRefresh={() => reload?.(true)}
    />
  );
}

export function World3DView({
  data,
  navigate,
  standaloneDemo = false,
  onRefresh,
  force2D = false,
}) {
  const { summary, stages = [], deals = [] } = data;
  const [selectedId, setSelectedId] = useState(null);
  const [hoveredDeal, setHoveredDeal] = useState(null);
  const [focusStage, setFocusStage] = useState(null);
  const [resetNonce, setResetNonce] = useState(0);
  const [dueOnly, setDueOnly] = useState(false);
  const [viewMode, setViewMode] = useState(force2D ? "2d" : "3d");
  const [webglUnavailable, setWebglUnavailable] = useState(force2D ? "2D fallback active." : null);

  const visibleDeals = useMemo(
    () => (dueOnly ? deals.filter((d) => d.followUpDue) : deals),
    [deals, dueOnly],
  );

  const selectedDeal = useMemo(
    () => deals.find((d) => d.id === selectedId) || null,
    [deals, selectedId],
  );

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const show2D = viewMode === "2d" || Boolean(webglUnavailable);

  return (
    <div className={`world3d-shell ${standaloneDemo ? "world3d-standalone" : ""}`}>
      {standaloneDemo && (
        <header className="world3d-demo-header">
          <div className="world3d-demo-brand">
            <span className="world3d-brand-badge">
              <Cuboid size={18} />
            </span>
            <div>
              <strong>Provefirst Desk · 3D Service Town</strong>
              <span>Interactive AI front-desk pipeline · Fictional demo data</span>
            </div>
          </div>
          <div className="world3d-demo-actions">
            <span className="world3d-demo-pill">
              <Sparkles size={13} /> Fictional Demo
            </span>
            <a className="world3d-nav-link" href="/demo">
              2D CRM Demo <ArrowRight size={13} />
            </a>
            <a className="world3d-nav-link primary" href="/signin">
              Sign in
            </a>
          </div>
        </header>
      )}

      <div className="world3d-hud-top">
        <div className="world3d-kpis" aria-label="Pipeline summary">
          <div className="world3d-kpi">
            <span>Open Pipeline</span>
            <strong>{money(summary.openPipelineValue, true)}</strong>
          </div>
          <div className={`world3d-kpi ${summary.dueNow > 0 ? "is-alert" : ""}`}>
            <span>Due Today</span>
            <strong>
              {summary.dueToday}
              {summary.overdue > 0 ? <small> +{summary.overdue} overdue</small> : null}
            </strong>
          </div>
          <div className="world3d-kpi is-won">
            <span>Win Rate</span>
            <strong>{summary.winRate === null ? "—" : `${summary.winRate}%`}</strong>
          </div>
          <div className="world3d-kpi">
            <span>Won Value</span>
            <strong>{money(summary.wonValue, true)}</strong>
          </div>
        </div>

        <div className="world3d-controls">
          <button
            type="button"
            className={`world3d-chip ${dueOnly ? "active" : ""}`}
            onClick={() => setDueOnly((v) => !v)}
            aria-pressed={dueOnly}
          >
            <Clock size={14} />
            <span>Follow-ups due ({summary.dealsWithDueFollowUp})</span>
          </button>
          {!show2D && (
            <button
              type="button"
              className="world3d-chip"
              onClick={() => {
                setFocusStage(null);
                setSelectedId(null);
                setResetNonce((n) => n + 1);
              }}
            >
              <RotateCcw size={14} />
              <span>Reset view</span>
            </button>
          )}
          <button
            type="button"
            className={`world3d-chip ${show2D ? "active" : ""}`}
            disabled={Boolean(webglUnavailable)}
            title={webglUnavailable || "Toggle 2D list fallback"}
            onClick={() => setViewMode((m) => (m === "3d" ? "2d" : "3d"))}
          >
            {show2D ? <Cuboid size={14} /> : <List size={14} />}
            <span>{show2D ? "3D View" : "2D List"}</span>
          </button>
          {onRefresh && (
            <button
              type="button"
              className="world3d-chip"
              onClick={onRefresh}
              aria-label="Refresh scene data"
            >
              Refresh
            </button>
          )}
        </div>
      </div>

      <div className="world3d-stage-strip" role="navigation" aria-label="Pipeline stage zones">
        {stages.map((s) => (
          <button
            key={s.stage}
            type="button"
            className={`world3d-stage-pill tone-${STAGE_TONES[s.stage] || "neutral"} ${focusStage === s.stage ? "active" : ""}`}
            onClick={() => {
              setFocusStage(s.stage);
              if (show2D) {
                const first = visibleDeals.find((d) => d.stage === s.stage);
                if (first) setSelectedId(first.id);
              }
            }}
          >
            <span className="stage-pill-name">{s.stage}</span>
            <span className="stage-pill-meta">
              {s.count} · {money(s.value, true)}
            </span>
            {s.dueCount > 0 && (
              <span className="stage-pill-due" title={`${s.dueCount} follow-up due`}>
                {s.dueCount} due
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="world3d-viewport">
        {webglUnavailable && (
          <div className="world3d-fallback-banner" role="status">
            <AlertTriangle size={15} />
            <span>3D WebGL is unavailable on this device — showing the interactive 2D stage list instead.</span>
          </div>
        )}

        {!show2D ? (
          <>
            <SceneCanvas
              deals={deals}
              stages={stages}
              selectedId={selectedId}
              focusStage={focusStage}
              resetNonce={resetNonce}
              dueOnly={dueOnly}
              onSelectDeal={(id) => setSelectedId(id)}
              onHoverDeal={setHoveredDeal}
              onWebGLUnavailable={(msg) => setWebglUnavailable(msg || "WebGL unavailable")}
            />
            <div className="world3d-legend" aria-hidden="true">
              <span><i className="dot-due" /> Glow = follow-up due</span>
              <span><i className="dot-won" /> Trophy = won deal</span>
              <span>Drag to orbit · Scroll/pinch to zoom · Tap object for stats</span>
            </div>
            {hoveredDeal && hoveredDeal.id !== selectedId && (
              <div className="world3d-hover-card" role="status">
                <strong>{hoveredDeal.title}</strong>
                <span>
                  {hoveredDeal.contact.name} · {hoveredDeal.stage} · {money(hoveredDeal.value)}
                </span>
              </div>
            )}
          </>
        ) : (
          <div className="world3d-2d-fallback" aria-label="2D pipeline list">
            {stages.map((stageObj) => {
              const stageDeals = visibleDeals.filter((d) => d.stage === stageObj.stage);
              return (
                <section className="world3d-2d-group" key={stageObj.stage}>
                  <header>
                    <h3>{stageObj.stage}</h3>
                    <span>{stageDeals.length} · {money(stageObj.value, true)}</span>
                  </header>
                  {stageDeals.length === 0 ? (
                    <p className="world3d-2d-empty">No matching deals in {stageObj.stage}.</p>
                  ) : (
                    <div className="world3d-2d-cards">
                      {stageDeals.map((deal) => (
                        <button
                          key={deal.id}
                          type="button"
                          className={`world3d-2d-card ${selectedId === deal.id ? "selected" : ""} ${deal.followUpDue ? "is-due" : ""}`}
                          onClick={() => setSelectedId(deal.id)}
                        >
                          <div className="card-top">
                            <strong>{deal.title}</strong>
                            <span>{money(deal.value)}</span>
                          </div>
                          <div className="card-meta">
                            <span>{deal.contact.name}{deal.contact.city ? ` · ${deal.contact.city}` : ""}</span>
                            {deal.followUpDue && <Tag tone="orange">Due</Tag>}
                            {deal.stage === "Won" && <Tag tone="green">Won</Tag>}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {deals.length === 0 && (
          <div className="world3d-empty-overlay">
            <Cuboid size={28} />
            <h2>No leads in the yard yet</h2>
            <p>Add an opportunity or send a lead via the AI desk MCP to watch this 3D town populate live.</p>
            {navigate && (
              <Button variant="primary" onClick={() => navigate("pipeline")}>
                Open Pipeline
              </Button>
            )}
          </div>
        )}

        {selectedDeal && (
          <aside className="world3d-drawer" aria-label={`Details for ${selectedDeal.title}`}>
            <div className="world3d-drawer-head">
              <div>
                <div className="world3d-drawer-tags">
                  <Tag tone={STAGE_TONES[selectedDeal.stage] || "neutral"}>
                    {selectedDeal.stage}
                  </Tag>
                  <Tag tone={selectedDeal.urgency === "high" ? "rose" : "neutral"}>
                    {selectedDeal.urgency} urgency
                  </Tag>
                  <Tag tone="neutral">{KIND_LABELS[selectedDeal.kind] || "Deal"}</Tag>
                </div>
                <h2>{selectedDeal.title}</h2>
                <div className="world3d-drawer-value">
                  <strong>{money(selectedDeal.value)}</strong>
                  <span>Source: {SOURCE_LABELS[selectedDeal.source] || selectedDeal.source}</span>
                </div>
              </div>
              <IconButton label="Close deal details" onClick={() => setSelectedId(null)}>
                <X size={18} />
              </IconButton>
            </div>

            <div className="world3d-drawer-body">
              <section className="drawer-section">
                <span className="eyebrow">Contact</span>
                <div className="drawer-contact-card">
                  <strong>{selectedDeal.contact.name}</strong>
                  {selectedDeal.contact.company && <span>{selectedDeal.contact.company}</span>}
                  <div className="drawer-contact-meta">
                    {selectedDeal.contact.city && (
                      <span><MapPin size={13} /> {selectedDeal.contact.city}</span>
                    )}
                    {selectedDeal.contact.phone && (
                      <span><Phone size={13} /> {selectedDeal.contact.phone}</span>
                    )}
                    {selectedDeal.contact.email && (
                      <span><Mail size={13} /> {selectedDeal.contact.email}</span>
                    )}
                  </div>
                </div>
              </section>

              <section className="drawer-section">
                <span className="eyebrow">Next follow-up</span>
                {selectedDeal.nextFollowUp ? (
                  <div className={`drawer-followup ${selectedDeal.nextFollowUp.isDue ? "is-due" : ""}`}>
                    <div className="followup-top">
                      <strong>{selectedDeal.nextFollowUp.reason}</strong>
                      {selectedDeal.nextFollowUp.isOverdue ? (
                        <Tag tone="rose">Overdue</Tag>
                      ) : selectedDeal.nextFollowUp.isDueToday ? (
                        <Tag tone="orange">Due today</Tag>
                      ) : (
                        <Tag tone="teal">Scheduled</Tag>
                      )}
                    </div>
                    <span className="followup-date">
                      <Clock size={13} />
                      {selectedDeal.nextFollowUp.dueDate
                        ? plainDate(selectedDeal.nextFollowUp.dueDate)
                        : "No due date"}
                      {" · "}
                      {selectedDeal.nextFollowUp.priority} priority
                    </span>
                  </div>
                ) : (
                  <p className="drawer-muted">
                    {selectedDeal.stage === "Won" ? (
                      <span className="won-note"><Trophy size={14} /> Closed won — no open follow-up needed.</span>
                    ) : (
                      "No open follow-up scheduled yet."
                    )}
                  </p>
                )}
              </section>

              <section className="drawer-section">
                <span className="eyebrow">Recent interactions</span>
                {selectedDeal.recentInteractions?.length ? (
                  <ul className="drawer-interactions">
                    {selectedDeal.recentInteractions.map((item) => {
                      const Icon = CHANNEL_ICONS[item.channel] || StickyNote;
                      return (
                        <li key={item.id}>
                          <span className="interaction-icon">
                            <Icon size={14} />
                          </span>
                          <div>
                            <div className="interaction-head">
                              <strong>{item.channel}</strong>
                              <span>{item.direction}</span>
                              <span>· {relativeTime(item.occurredAt)}</span>
                            </div>
                            <p>{item.summary}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="drawer-muted">No interactions logged yet.</p>
                )}
              </section>

              {selectedDeal.notes && (
                <section className="drawer-section">
                  <span className="eyebrow">Deal notes</span>
                  <p className="drawer-notes">{selectedDeal.notes}</p>
                </section>
              )}

              {!standaloneDemo && navigate && (
                <div className="drawer-actions">
                  <Button variant="primary" onClick={() => navigate("pipeline")}>
                    Open in Pipeline <ArrowRight size={14} />
                  </Button>
                  <Button onClick={() => navigate("tasks")}>
                    View Tasks
                  </Button>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

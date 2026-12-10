"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Activity,
  ArrowDownLeft,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Clock3,
  CreditCard,
  Fingerprint,
  LayoutDashboard,
  LockKeyhole,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import type { Actor } from "../lib/payments";

type Payment = {
  id: string;
  reference: string;
  merchant: string;
  amount: number;
  currency: string;
  status: "approved" | "declined" | "refunded";
  risk: number;
  reasons: string[];
  created_at: string;
};
type Overview = {
  actor?: Actor;
  payments: Payment[];
  stats: {
    volume: string;
    total: number;
    approved: number;
    declined: number;
    refunded: number;
  };
  series: { day: string; volume: string }[];
  merchants: { id: string; display_name: string }[];
};
type View = "Overview" | "Transactions" | "Risk monitoring";
const number = new Intl.NumberFormat("en-US");
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
const date = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const money = (amount: number | string) => dollars.format(Number(amount) / 100);
const labeledRisk = (risk: number) =>
  risk >= 60 ? "High" : risk >= 30 ? "Medium" : "Low";
const pageSize = 6;

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch("/api/" + url, options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Request failed");
  return result;
}

function Status({ status }: { status: Payment["status"] }) {
  return (
    <span className={"status " + status}>
      <i />
      {status}
    </span>
  );
}
function Risk({ risk }: { risk: number }) {
  const label = labeledRisk(risk);
  return (
    <span className={"risk " + label.toLowerCase()}>
      <i />
      {label} <span>{risk}</span>
    </span>
  );
}

function VolumeChart({ series }: { series: Overview["series"] }) {
  const values = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(Date.now() - (6 - index) * 86400000)
      .toISOString()
      .slice(0, 10);
    return {
      day,
      amount: Number(series.find((point) => point.day === day)?.volume ?? 0),
    };
  });
  const max = Math.max(
    100000,
    Math.ceil(Math.max(...values.map((value) => value.amount)) / 100000) *
      100000,
  );
  return (
    <div className="chart" aria-label="Approved payment volume by UTC day">
      <div className="chart-axis">
        {[1, 0.75, 0.5, 0.25, 0].map((fraction) => (
          <span key={fraction}>${number.format((max * fraction) / 100)}</span>
        ))}
      </div>
      <div className="chart-data">
        {values.map(({ day, amount }, index) => (
          <div key={day} className="chart-column">
            <div className="bar-space">
              <div
                className={index === 6 ? "bar today" : "bar"}
                style={{ height: (amount / max) * 100 + "%" }}
                tabIndex={0}
                aria-label={date.format(new Date(day)) + ": " + money(amount)}
              >
                <span>{money(amount)}</span>
              </div>
            </div>
            <small>{date.format(new Date(day))}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Dashboard({
  previewEnabled,
}: {
  previewEnabled: boolean;
}) {
  const [overview, setOverview] = useState<Overview>();
  const [view, setView] = useState<View>("Overview");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const [modal, setModal] = useState<"login" | "payment" | "detail">();
  const [selected, setSelected] = useState<Payment>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const pendingKey = useRef<{ input: string; key: string } | null>(null);
  const actor = overview?.actor;

  const refresh = useCallback(async () => {
    try {
      setOverview(await api<Overview>("overview"));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== "Sign in to continue")
        throw error;
      setOverview(previewEnabled ? await api<Overview>("preview") : undefined);
    }
  }, [previewEnabled]);

  useEffect(() => {
    refresh()
      .catch((error) => setError(error.message))
      .finally(() => setLoaded(true));
  }, [refresh]);
  useEffect(() => {
    if (modal && !dialog.current?.open) dialog.current?.showModal();
    if (!modal && dialog.current?.open) dialog.current?.close();
  }, [modal]);

  const payments = useMemo(
    () =>
      (overview?.payments ?? []).filter((payment) => {
        const matches = [payment.reference, payment.id, payment.merchant].some(
          (value) => value.toLowerCase().includes(query.toLowerCase().trim()),
        );
        return (
          matches &&
          (filter === "all" || payment.status === filter) &&
          (view !== "Risk monitoring" || payment.risk >= 30)
        );
      }),
    [overview, filter, query, view],
  );

  const open = (value: typeof modal) => {
    setError("");
    setModal(value);
  };
  const navigate = (value: View) => {
    setQuery("");
    setFilter("all");
    setPage(0);
    setView(value);
  };
  const activePage = Math.min(
    page,
    Math.max(0, Math.ceil(payments.length / pageSize) - 1),
  );
  const shown = payments.slice(
    activePage * pageSize,
    (activePage + 1) * pageSize,
  );

  async function perform(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async () => {
      if (modal === "login") {
        await api("auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(form)),
        });
      } else {
        const amount = String(form.get("amount"));
        const [whole, cents = ""] = amount.split(".");
        if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount))
          throw new Error("Enter a USD amount with up to two decimal places.");
        const input = JSON.stringify({
          reference: form.get("reference"),
          merchantId: form.get("merchantId"),
          amount: Number(whole) * 100 + Number(cents.padEnd(2, "0")),
        });
        if (pendingKey.current?.input !== input)
          pendingKey.current = { input, key: crypto.randomUUID() };
        const result = await api<{ data: Payment }>("payments", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": pendingKey.current.key,
          },
          body: input,
        });
        pendingKey.current = null;
        setNotice("Simulated payment " + result.data.status + ".");
        navigate("Transactions");
      }
      setModal(undefined);
      await refresh();
    });
  }

  function exportPayments() {
    const csv = [
      "id,reference,merchant,amount_cents,currency,status,risk,created_at",
      ...payments.map((payment) =>
        [
          payment.id,
          payment.reference,
          payment.merchant,
          payment.amount,
          payment.currency,
          payment.status,
          payment.risk,
          payment.created_at,
        ]
          .map((value) => {
            const cell = String(value);
            return (
              '"' +
              (/^[\s]*[=+\-@]/.test(cell) || /^[\t\r\n]/.test(cell)
                ? "'"
                : "") +
              cell.replaceAll('"', '""') +
              '"'
            );
          })
          .join(","),
      ),
    ].join("\n");
    const url = URL.createObjectURL(
      new Blob([csv], { type: "text/csv;charset=utf-8" }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "payshield-transactions.csv";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const stats = overview?.stats;
  const kpis = stats
    ? [
        {
          title: "Approved volume",
          value: money(stats.volume),
          caption: "Current approved payments",
          Icon: Wallet,
          color: "violet",
        },
        {
          title: "Transactions",
          value: number.format(stats.total),
          caption: "All simulated payments",
          Icon: ArrowLeftRight,
          color: "blue",
        },
        {
          title: "Approval rate",
          value:
            (stats.total
              ? (
                  ((stats.approved + stats.refunded) / stats.total) *
                  100
                ).toFixed(1)
              : "0.0") + "%",
          caption: "Approved including refunds",
          Icon: CircleCheck,
          color: "green",
        },
        {
          title: "Risk declines",
          value: number.format(stats.declined),
          caption: "Blocked by fraud rules",
          Icon: ShieldAlert,
          color: "orange",
        },
      ]
    : [];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span>
            <ShieldCheck size={23} />
          </span>
          PayShield
        </div>
        <div className="workspace">
          <span className="workspace-icon">
            <CreditCard size={16} />
          </span>
          <div>
            Payments workspace<small>Simulation environment</small>
          </div>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Workspace">
          {(
            [
              { name: "Overview", Icon: LayoutDashboard },
              { name: "Transactions", Icon: ArrowLeftRight },
              { name: "Risk monitoring", Icon: Shield },
            ] as const
          ).map(({ name, Icon }) => (
            <button
              key={name}
              className={name === view ? "active" : ""}
              aria-current={name === view ? "page" : undefined}
              onClick={() => navigate(name)}
            >
              <Icon size={17} />
              <span>{name}</span>
            </button>
          ))}
        </nav>
        <div className="identity">
          <span className="avatar">
            {actor
              ? actor.display_name
                  .split(" ")
                  .slice(0, 2)
                  .map((word) => word[0])
                  .join("")
              : "PS"}
          </span>
          <div>
            <strong>{actor?.display_name ?? "Sandbox visitor"}</strong>
            <small>{actor?.role ?? "Read-only access"}</small>
          </div>
          {actor && (
            <button
              type="button"
              title="Sign out"
              aria-label="Sign out"
              onClick={() =>
                void perform(async () => {
                  await api("auth/logout", { method: "POST" });
                  setOverview(undefined);
                  navigate("Overview");
                  await refresh();
                })
              }
            >
              <LogOut size={16} />
            </button>
          )}
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <span>
            Workspace <ChevronRight size={14} />
            <b>{view}</b>
          </span>
          <div>
            <span className="sandbox">
              <i /> Sandbox mode
            </span>
            {!actor && (
              <button
                className="button login-button"
                onClick={() => open("login")}
              >
                <LogIn size={15} /> Sign in
              </button>
            )}
          </div>
        </header>
        <main>
          <div className="page-title">
            <div>
              <h1>{view === "Overview" ? "Payment overview" : view}</h1>
              <p>
                {view === "Overview"
                  ? "Monitor payment activity, approvals, and fraud signals."
                  : view === "Transactions"
                    ? "Search and review simulated payment activity."
                    : "Review transactions flagged by the fraud scoring rules."}
              </p>
            </div>
            <div className="actions">
              {overview && (
                <button className="button" onClick={exportPayments}>
                  <ArrowDownToLine size={16} /> Export CSV
                </button>
              )}
              {actor?.role === "customer" && (
                <button
                  className="button primary"
                  onClick={() => open("payment")}
                >
                  <Plus size={17} /> New payment
                </button>
              )}
            </div>
          </div>
          {!modal && error && (
            <p className="message error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="message" role="status">
              {notice}
            </p>
          )}
          {!loaded && (
            <div className="panel empty">Loading payment activity…</div>
          )}
          {loaded && !overview && (
            <div className="panel empty">
              <LockKeyhole size={26} />
              <h2>Sign in to PayShield</h2>
              <p>Use your workspace credentials and authenticator code.</p>
              <button className="button primary" onClick={() => open("login")}>
                Sign in <ArrowRight size={16} />
              </button>
            </div>
          )}
          {overview && stats && (
            <>
              {view === "Overview" && (
                <>
                  <div className="kpis">
                    {kpis.map(({ title, value, caption, Icon, color }) => (
                      <section className="panel kpi" key={title}>
                        <span className={"tile " + color}>
                          <Icon size={19} />
                        </span>
                        <p>{title}</p>
                        <strong>{value}</strong>
                        <small>{caption}</small>
                      </section>
                    ))}
                  </div>
                  <div className="reports">
                    <section className="panel report">
                      <header>
                        <div>
                          <h2>Payment volume</h2>
                          <p>Approved payments by day</p>
                        </div>
                        <span className="period">
                          <Clock3 size={14} /> Last 7 days
                        </span>
                      </header>
                      <VolumeChart series={overview.series} />
                    </section>
                    <section className="panel report outcomes">
                      <header>
                        <div>
                          <h2>Payment outcomes</h2>
                          <p>Breakdown by current status</p>
                        </div>
                        <span className="tile violet">
                          <Activity size={18} />
                        </span>
                      </header>
                      <div
                        className="donut"
                        style={{
                          background: stats.total
                            ? "conic-gradient(#5858e8 0 " +
                              (stats.approved / stats.total) * 100 +
                              "%, #f79570 0 " +
                              ((stats.approved + stats.declined) /
                                stats.total) *
                                100 +
                              "%, #a2a9fc 0)"
                            : "#e9ebfa",
                        }}
                      >
                        <div>
                          <strong>{stats.total}</strong>
                          <small>Total payments</small>
                        </div>
                      </div>
                      <div className="legend">
                        {(["approved", "declined", "refunded"] as const).map(
                          (status) => (
                            <div key={status}>
                              <i className={status} />
                              <span>{status}</span>
                              <b>{stats[status]}</b>
                            </div>
                          ),
                        )}
                      </div>
                    </section>
                  </div>
                </>
              )}
              <section className="panel ledger">
                <header>
                  <div>
                    <h2>
                      {view === "Overview"
                        ? "Recent transactions"
                        : view === "Risk monitoring"
                          ? "Flagged transactions"
                          : "Transaction ledger"}
                    </h2>
                    <p>
                      {actor
                        ? "Activity within your account scope"
                        : "Synthetic transaction activity"}
                    </p>
                  </div>
                  <div className="table-controls">
                    <label className="search">
                      <Search size={16} />
                      <input
                        aria-label="Search transactions"
                        placeholder="Search transactions"
                        value={query}
                        onChange={(event) => {
                          setQuery(event.target.value);
                          setPage(0);
                        }}
                      />
                    </label>
                    <label className="select">
                      <select
                        aria-label="Filter status"
                        value={filter}
                        onChange={(event) => {
                          setFilter(event.target.value);
                          setPage(0);
                        }}
                      >
                        <option value="all">All statuses</option>
                        <option value="approved">Approved</option>
                        <option value="declined">Declined</option>
                        <option value="refunded">Refunded</option>
                      </select>
                      <ChevronDown size={14} />
                    </label>
                  </div>
                </header>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Transaction</th>
                        <th>Merchant</th>
                        <th>Date (UTC)</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Risk score</th>
                        <th aria-label="Details" />
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((payment) => (
                        <tr key={payment.id}>
                          <td>
                            <div className="transaction">
                              <span className="transaction-icon">
                                <ArrowUpRight size={17} />
                              </span>
                              <div>
                                <b>{payment.reference}</b>
                                <small>
                                  {payment.id.slice(0, 8)}…
                                  {payment.id.slice(-4)}
                                </small>
                              </div>
                            </div>
                          </td>
                          <td>{payment.merchant}</td>
                          <td>{date.format(new Date(payment.created_at))}</td>
                          <td className="amount">{money(payment.amount)}</td>
                          <td>
                            <Status status={payment.status} />
                          </td>
                          <td>
                            <Risk risk={payment.risk} />
                          </td>
                          <td>
                            <button
                              className="icon-button"
                              aria-label={"View " + payment.reference}
                              onClick={() => {
                                setSelected(payment);
                                open("detail");
                              }}
                            >
                              <ChevronRight size={17} />
                            </button>
                          </td>
                        </tr>
                      ))}
                      {shown.length === 0 && (
                        <tr>
                          <td className="no-results" colSpan={7}>
                            No transactions match your selection.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
                <footer>
                  <span>
                    {payments.length
                      ? activePage * pageSize +
                        1 +
                        "–" +
                        Math.min((activePage + 1) * pageSize, payments.length) +
                        " of " +
                        payments.length +
                        " transactions"
                      : "0 transactions"}
                  </span>
                  <div>
                    <button
                      className="icon-button"
                      aria-label="Previous page"
                      disabled={activePage === 0}
                      onClick={() => setPage(activePage - 1)}
                    >
                      <ChevronLeft size={17} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="Next page"
                      disabled={(activePage + 1) * pageSize >= payments.length}
                      onClick={() => setPage(activePage + 1)}
                    >
                      <ChevronRight size={17} />
                    </button>
                  </div>
                </footer>
              </section>
            </>
          )}
          <div className="main-footer">
            <ShieldCheck size={15} /> PayShield <span>·</span> Simulated
            payments only
          </div>
        </main>
      </div>
      <dialog
        ref={dialog}
        aria-labelledby="dialog-title"
        onClose={() => setModal(undefined)}
      >
        <div className="modal-head">
          <span className="tile violet">
            {modal === "login" ? (
              <Fingerprint size={22} />
            ) : modal === "payment" ? (
              <CreditCard size={22} />
            ) : (
              <ArrowLeftRight size={22} />
            )}
          </span>
          <button
            className="icon-button"
            aria-label="Close dialog"
            onClick={() => setModal(undefined)}
          >
            <X size={20} />
          </button>
        </div>
        <h2 id="dialog-title">
          {modal === "login"
            ? "Sign in"
            : modal === "payment"
              ? "New simulated payment"
              : "Transaction details"}
        </h2>
        {error && modal && (
          <p className="message error" role="alert">
            {error}
          </p>
        )}
        {modal === "login" && (
          <form onSubmit={submit}>
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <label>
              Authenticator code
              <input
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                autoComplete="one-time-code"
                required
              />
            </label>
            <button className="button primary" disabled={busy}>
              {busy ? "Signing in…" : "Sign in"} <ArrowRight size={16} />
            </button>
          </form>
        )}
        {modal === "payment" && (
          <form onSubmit={submit}>
            <label>
              Merchant
              <select name="merchantId" required>
                {overview?.merchants.map((merchant) => (
                  <option key={merchant.id} value={merchant.id}>
                    {merchant.display_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reference
              <input name="reference" required maxLength={80} />
            </label>
            <label>
              Amount (USD)
              <input
                name="amount"
                inputMode="decimal"
                required
                placeholder="0.00"
              />
            </label>
            <button className="button primary" disabled={busy}>
              {busy ? "Submitting…" : "Simulate payment"}
            </button>
          </form>
        )}
        {modal === "detail" && selected && (
          <div className="details">
            <p className="detail-ref">{selected.reference}</p>
            <dl>
              <div>
                <dt>Payment ID</dt>
                <dd className="payment-id">{selected.id}</dd>
              </div>
              <div>
                <dt>Merchant</dt>
                <dd>{selected.merchant}</dd>
              </div>
              <div>
                <dt>Amount</dt>
                <dd>{money(selected.amount)}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <dd>
                  <Status status={selected.status} />
                </dd>
              </div>
              <div>
                <dt>Risk</dt>
                <dd>
                  <Risk risk={selected.risk} />
                </dd>
              </div>
              <div>
                <dt>Risk signals</dt>
                <dd>{selected.reasons.join(", ") || "No rules triggered"}</dd>
              </div>
            </dl>
            {actor &&
              actor.role !== "customer" &&
              selected.status === "approved" && (
                <button
                  className="button primary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      const input = selected.id;
                      if (pendingKey.current?.input !== input)
                        pendingKey.current = {
                          input,
                          key: crypto.randomUUID(),
                        };
                      await api("payments/" + input + "/refund", {
                        method: "POST",
                        headers: { "Idempotency-Key": pendingKey.current.key },
                      });
                      pendingKey.current = null;
                      setModal(undefined);
                      setNotice("Full simulated refund recorded.");
                      await refresh();
                    })
                  }
                >
                  {busy ? <RefreshCw size={16} /> : <ArrowDownLeft size={16} />}{" "}
                  Confirm full refund
                </button>
              )}
          </div>
        )}
      </dialog>
    </div>
  );
}

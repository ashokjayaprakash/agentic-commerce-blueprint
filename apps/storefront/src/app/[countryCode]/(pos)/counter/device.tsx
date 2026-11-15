"use client"

import { useEffect, useRef, useState } from "react"

import { okLines, rupees, type Bill } from "./bill"

export type Phase = "shopping" | "review" | "qr" | "paid"
export type StatusMode = "" | "listening" | "thinking" | "speaking"

/** Total in rupees that counts up and bumps when it changes (the sample's total animation). */
const AnimatedTotal = ({ rupeeTotal }: { rupeeTotal: number }) => {
  const [shown, setShown] = useState(rupeeTotal)
  const [bump, setBump] = useState(0)
  const from = useRef(rupeeTotal)

  useEffect(() => {
    if (from.current === rupeeTotal) return
    const start = from.current
    const t0 = performance.now()
    let raf = 0
    setBump((b) => b + 1)
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 600)
      setShown(Math.round(start + (rupeeTotal - start) * k))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    from.current = rupeeTotal
    return () => cancelAnimationFrame(raf)
  }, [rupeeTotal])

  return (
    <b key={bump} className={bump ? "bump" : ""}>
      {rupees(shown)}
    </b>
  )
}

type DeviceProps = {
  dark: boolean
  bill: Bill
  totalMinor: number
  phase: Phase
  status: { mode: StatusMode; text: string }
  qrImage: string
  qrItems: string
  amountMinor: number
  payerName: string
  paying: boolean
  onPick: (n: number) => void
  onPay: () => void
}

export const Device = ({
  dark,
  bill,
  totalMinor,
  phase,
  status,
  qrImage,
  qrItems,
  amountMinor,
  payerName,
  paying,
  onPick,
  onPay,
}: DeviceProps) => {
  const items = okLines(bill).reduce((n, l) => n + l.quantity, 0)
  const amount = rupees(amountMinor / 100)
  return (
    <>
      <div className="device">
        <div className={`screen${dark ? " dark" : ""}`}>
          <div className="hdr">
            <b>Kirana Commerce</b>
            <span className="lang">TA · EN</span>
          </div>
          <div className="keys">
            <span>
              <i>D</i>Pay
            </span>
            <span>
              <i>B</i>QR
            </span>
            <span>
              <i>C</i>Clr
            </span>
            <span>
              <i>#</i>Del
            </span>
            <span>
              <i>Hold</i>Ask
            </span>
          </div>
          <div className="body">
            <p className="label">YOUR BILL</p>
            <div className="lines">
              {bill.lines.length === 0 ? (
                <div className="empty">
                  <b>Ask for anything</b>Items appear here as you say them.
                </div>
              ) : (
                bill.lines.map((l) =>
                  l.state === "choice" ? (
                    <div
                      key={l.key}
                      id={`kcline-${l.key}`}
                      className="line choice"
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                        }}
                      >
                        <span className="n">{l.name}</span>
                        <span
                          className="a"
                          style={{ font: "600 11px/19px var(--sans)" }}
                        >
                          Which one?
                        </span>
                      </div>
                      <div className="opts">
                        {l.options?.map((o, j) => (
                          <button
                            key={o.variant_id}
                            className="opt"
                            onClick={() => onPick(j + 1)}
                          >
                            <span className="k">{j + 1}</span>
                            <span className="t">{o.short ?? o.title}</span>
                            <span className="p">{rupees(o.price)}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div
                      key={l.key}
                      id={`kcline-${l.key}`}
                      className={`line${l.state === "ok" ? "" : ` ${l.state}`}`}
                    >
                      <div>
                        <div className="n">
                          {l.name}
                          {l.isNew && l.state === "ok" ? (
                            <span className="new">NEW</span>
                          ) : null}
                        </div>
                        <div className="m">{l.meta}</div>
                      </div>
                      <span className="a">
                        {l.state === "out"
                          ? "—"
                          : rupees((l.unit * l.quantity) / 100)}
                      </span>
                    </div>
                  )
                )
              )}
            </div>
            <div className="total">
              <span>{`TOTAL · ${items} ITEM${items === 1 ? "" : "S"}`}</span>
              <AnimatedTotal rupeeTotal={totalMinor / 100} />
            </div>
            <div className={`review${phase === "review" ? " show" : ""}`}>
              Owner: check the bill, press <b>D</b> to confirm
            </div>
            <div className={`overlay${phase === "qr" ? " show" : ""}`}>
              <span className="eyebrow2">SCAN TO PAY · ANY UPI APP</span>
              <div className="qr">
                {qrImage ? (
                  // eslint-disable-next-line @next/next/no-img-element -- generated data URL
                  <img
                    src={qrImage}
                    alt="UPI payment QR"
                    style={{ width: "100%", height: "100%" }}
                  />
                ) : null}
              </div>
              <div className="big">{amount}</div>
              <div className="sub">{qrItems}</div>
            </div>
            <div className={`overlay${phase === "paid" ? " show" : ""}`}>
              <div className="tick">
                <svg
                  width="58"
                  height="58"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </div>
              <span className="eyebrow2" style={{ color: "var(--sfg)" }}>
                PAYMENT RECEIVED
              </span>
              <div className="big">{amount}</div>
              <div className="sub">Stock updated · lost sale logged</div>
            </div>
          </div>
          <div className={`status ${status.mode}`} aria-live="polite">
            <div className="bars">
              <i />
              <i />
              <i />
              <i />
              <i />
            </div>
            <span>{status.text}</span>
          </div>
        </div>
      </div>
      <div
        className={`phone${phase === "qr" || phase === "paid" ? " show" : ""}`}
        aria-label="Customer phone"
      >
        <div className="pscreen">
          {phase === "paid" ? (
            <>
              <div className="ok" style={{ fontSize: 42 }}>
                ✓
              </div>
              <div className="amt">{amount}</div>
              <div className="ok">Paid</div>
              <div className="to">to {payerName}</div>
            </>
          ) : (
            <>
              <div className="to">
                Paying <b>{payerName}</b>
              </div>
              <div className="amt">{amount}</div>
              <div className="to">UPI · sandbox</div>
              <button className="pay" onClick={onPay} disabled={paying}>
                Pay
              </button>
            </>
          )}
        </div>
      </div>
    </>
  )
}

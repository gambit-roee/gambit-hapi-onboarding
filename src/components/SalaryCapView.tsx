import { fmtMoney } from '../chat/templates'
import { useAppState } from '../state/appReducer'

export function SalaryCapView() {
  const { salaryCap } = useAppState()
  if (!salaryCap) return null
  const rows: [string, number][] = [
    ['Salary cap', salaryCap.salaryCap],
    ['Luxury tax line', salaryCap.luxuryTaxLine],
    ['First apron', salaryCap.firstApron],
    ['Second apron', salaryCap.secondApron],
    ['Mid-level exception', salaryCap.midLevelException],
    ['Veteran minimum', salaryCap.veteranMinimum],
  ]
  return (
    <section className="panel">
      <h2>Salary Cap — {salaryCap.season}</h2>
      <dl className="cap-grid">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{fmtMoney(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

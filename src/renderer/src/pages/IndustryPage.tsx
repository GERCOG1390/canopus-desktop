import { INDUSTRY_ID as INDUSTRY, ADVANCED_INDUSTRY_ID as ADVANCED_INDUSTRY, REACTIONS_ID as REACTIONS } from '../lib/skillIds'
import { FACILITIES, colonyIncome, extractorPerHour, jobTimeFactor, reactionTimeFactor, rigBonus, securityBand, type Facility } from '../../../shared/industryRules'
import { useCharacter } from '../CharacterContext'
import { useEffect, useState, type ChangeEvent } from 'react'
import type { PiSchematic, SkillReq } from '../../../shared/sde'
import { useApp, useLang } from '../AppContext'
import { MissingSkillsBox } from '../components/skills'
import { TypeLink } from '../components/TypeLink'
import { Card, Empty, ErrorBox, Loading, ProgressBar, RequireLogin, SearchBox, Sec, Stat, Tabs } from '../components/ui'
import { esi, resolveNames, systemInfo } from '../lib/esi'
import { fixed, fmtDate, fmtDuration, fmtIsk, fmtNum } from '../lib/format'
import { batchCost, jitaPrices, saleOf, withSales, type Price } from '../lib/market'
import { SaleNote } from '../components/SaleNote'
import { useFeeDefaults, useTradeFees } from '../lib/tradeFees'
import { translate } from '../i18n'
import { getBasic, searchSystemsSde, searchTypesSde, tn } from '../lib/sde'
import { useAsync, useTick } from '../lib/useAsync'
import Structures from './Structures'
import Moons from './Moons'
import PiCalculator from './PiCalculator'
import Invention from './Invention'
import OrePlan from './OrePlan'
import ProductionChain from './ProductionChain'

type Tab = 'calc' | 'chain' | 'invention' | 'ore' | 'jobs' | 'pi' | 'picalc' | 'structures' | 'moons'

export default function IndustryPage() {
  const { pageArg } = useApp()
  const [tab, setTab] = useState<Tab>('calc')
  useEffect(() => {
    if (pageArg) setTab('calc')
  }, [pageArg])
  return (
    <div className="page">
      <Tabs
        tabs={[
          { id: 'calc', label: 'Калькулятор производства', group: 'Производство' },
          { id: 'chain', label: 'Цепочка', group: 'Производство' },
          { id: 'invention', label: 'Инвенция', group: 'Производство' },
          { id: 'ore', label: 'Руда под минералы', group: 'Производство' },
          { id: 'jobs', label: 'Мои работы', group: 'Производство' },
          { id: 'pi', label: 'Мои колонии', group: 'Планеты' },
          { id: 'picalc', label: 'Расчёт планетарки', group: 'Планеты' },
          { id: 'structures', label: 'Структуры', group: 'Корпорация' },
          { id: 'moons', label: 'Луны', group: 'Корпорация' }
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'calc' && <Calculator />}
      {tab === 'invention' && <Invention />}
      {tab === 'chain' && <ProductionChain />}
      {tab === 'ore' && <OrePlan />}
      {tab === 'jobs' && <Jobs />}
      {tab === 'structures' && <Structures />}
      {tab === 'moons' && <Moons />}
      {tab === 'pi' && <Planets />}
      {tab === 'picalc' && <PiCalculator />}
    </div>
  )
}

// ---------------- Manufacturing calculator ----------------

const REACTION = 'reaction'
/** SCC surcharge added to every industry job. */
const SCC_SURCHARGE = 0.04

/** Blueprint (or reaction formula) data from the local SDE; accepts a product or the blueprint itself. */
async function findBlueprint(typeId: number) {
  let bp = await window.api.sde.blueprintForProduct(typeId)
  if (!bp) {
    // Maybe the user picked the blueprint: use its product.
    const info = await window.api.sde.info(typeId)
    const act = info.blueprint?.act.manufacturing ?? info.blueprint?.act.reaction
    const product = act?.prod?.[0]?.[0]
    if (product) bp = await window.api.sde.blueprintForProduct(product)
  }
  if (!bp?.data.mat?.length || !bp.data.prod?.length) throw new Error('Для этого предмета нет чертежа или формулы реакции')
  const skillIds = (bp.data.skills ?? []).map(([id]) => id)
  const skillDogma = await window.api.sde.dogmaAttrs(skillIds, [275, 180, 181])
  const skillReqs: Record<number, SkillReq> = Object.fromEntries(
    (bp.data.skills ?? []).map(([id, level]) => [id, { level, rank: skillDogma[id][275] || 1, primary: skillDogma[id][180], secondary: skillDogma[id][181] }])
  )
  return {
    skillReqs,
    bpId: bp.bp,
    activity: bp.activity,
    time: bp.data.time,
    maxRuns: bp.maxRuns,
    productTypeID: bp.data.prod[0][0],
    productQuantity: bp.data.prod[0][1],
    materials: bp.data.mat.map(([typeid, quantity]) => ({ typeid, quantity })),
    skills: bp.data.skills ?? []
  }
}

function Calculator() {
  const { pageArg } = useApp()
  const lang = useLang()
  const [product, setProduct] = useState<{ id: number; name: string } | null>(null)
  useEffect(() => {
    if (pageArg) setProduct({ id: pageArg, name: tn(getBasic(pageArg)?.n, lang) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageArg])
  const [runs, setRuns] = useState(1)
  const [me, setMe] = useState(10)
  const [te, setTe] = useState(20)
  const [facility, setFacility] = useState<Facility['id']>('npc')
  const place = FACILITIES.find((f) => f.id === facility)!
  /** Engineering or reaction rigs on the structure: none, Tech I or Tech II */
  const [rigMe, setRigMe] = useState<0 | 1 | 2>(0)
  const [rigTe, setRigTe] = useState<0 | 1 | 2>(0)
  const [broker, setBroker] = useState(1.5)
  const char = useCharacter()
  const skill = (id: number): number => (char.skills ? (char.skills.get(id)?.active ?? 0) : 5)
  // Fees from the pilot's skills once they are known; the fields stay editable.
  // An invented blueprint starts at ME 2 / TE 4, not at the 10 / 20 of a researched original.
  const inventable = useAsync(() => window.api.sde.inventableTypes(), [])
  const invented = !!product && !!inventable.data?.includes(product.id)
  useEffect(() => {
    setMe(invented ? 2 : 10)
    setTe(invented ? 4 : 20)
  }, [product?.id, invented])
  const [facilityTax, setFacilityTax] = useState(0.25)
  const [salesTax, setSalesTax] = useState(3.37)
  // The pilot's own fees in Jita (skills and standings); the fields stay editable.
  useFeeDefaults(useTradeFees(), setSalesTax, setBroker)
  const [priceBasis, setPriceBasis] = useState<'sell' | 'buy'>('sell')
  const [system, setSystem] = useState<{ id: number; name: string }>({ id: 30000142, name: 'Jita' })

  const bp = useAsync(async () => (product ? findBlueprint(product.id) : null), [product?.id])

  const market = useAsync(async () => {
    if (!bp.data) return null
    const ids = [bp.data.productTypeID, ...bp.data.materials.map((m) => m.typeid)]
    const [prices, adjusted, indices, sys] = await Promise.all([
      // The product's sale price checked against what it trades at (a slow item's sell order may never fill).
      jitaPrices(ids).then((p) => withSales(p, undefined, [bp.data!.productTypeID])),
      esi<{ type_id: number; adjusted_price?: number }[]>('/markets/prices/'),
      esi<{ solar_system_id: number; cost_indices: { activity: string; cost_index: number }[] }[]>('/industry/systems/'),
      systemInfo(system.id)
    ])
    const adj = new Map(adjusted.map((p) => [p.type_id, p.adjusted_price ?? 0]))
    const activityName = bp.data.activity === REACTION ? 'reaction' : 'manufacturing'
    const costIndex = indices.find((s) => s.solar_system_id === system.id)?.cost_indices.find((c) => c.activity === activityName)?.cost_index ?? 0
    return { prices, adj, costIndex, sys }
  }, [bp.data, system.id])

  const isReaction = bp.data?.activity === REACTION
  // Reactions run only in refineries, manufacturing in stations and engineering complexes.
  useEffect(() => {
    if (!!place.reactions !== isReaction) setFacility(isReaction ? 'athanor' : 'npc')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReaction])
  const effectiveMe = isReaction ? 0 : me
  // The system's security sets what a rig is worth (null-sec 2.1×, low-sec 1.9× for manufacturing).
  const band = securityBand(market.data?.sys.security_status ?? 1)
  const rigMeBonus = place.id === 'npc' ? 0 : rigBonus('me', rigMe, band, isReaction)
  const rigTeBonus = place.id === 'npc' ? 0 : rigBonus('te', rigTe, band, isReaction)
  // The hull's role bonus and the rig: two savings, one after the other.
  const structureBonus = (1 - (1 - place.me / 100) * (1 - rigMeBonus / 100)) * 100
  const effectiveTe = isReaction ? 0 : te
  const qtyOf = (base: number) => Math.max(runs, Math.ceil(Number((base * runs * (1 - effectiveMe / 100) * (1 - structureBonus / 100)).toFixed(2))))
  // Bought from sell orders, a batch runs up the book: each material's cost for the quantity the job needs.
  const depth = useAsync(
    async () => (bp.data && priceBasis === 'sell' ? batchCost(bp.data.materials.map((m) => ({ typeId: m.typeid, qty: qtyOf(m.quantity) }))) : null),
    [bp.data, priceBasis, runs, effectiveMe, structureBonus]
  )

  let body = <Empty>Выберите предмет, который хотите произвести (поиск на русском или английском).</Empty>
  if (product && bp.loading) body = <Loading label="Загружаю чертёж…" />
  else if (bp.error) body = <ErrorBox error={bp.error} />
  else if (bp.data && market.loading) body = <Loading label="Загружаю цены и индексы…" />
  else if (market.error) body = <ErrorBox error={market.error} />
  else if (bp.data && market.data) {
    const details = bp.data
    const { materials } = details
    const { prices, adj, costIndex, sys } = market.data
    const price = (id: number) => (priceBasis === 'sell' ? prices.get(id)?.sell.best : prices.get(id)?.buy.best) ?? 0

    const rows = materials.map((m) => {
      const qty = qtyOf(m.quantity)
      const book = depth.data?.get(m.typeid)
      // The book's average for this many when it has them; the best order otherwise (and the shortfall shown).
      const unit = book && book.avg > 0 ? Math.max(book.avg, price(m.typeid)) : price(m.typeid)
      return { ...m, qty, unit, total: qty * unit, short: book?.short ?? 0 }
    })
    const materialCost = rows.reduce((s, r) => s + r.total, 0)
    const eiv = materials.reduce((s, m) => s + m.quantity * (adj.get(m.typeid) ?? 0), 0) * runs
    const jobCost = eiv * (costIndex * (1 - (isReaction ? 0 : place.cost) / 100) + facilityTax / 100 + SCC_SURCHARGE)
    const outputQty = details.productQuantity * runs
    const productPrice = prices.get(details.productTypeID)
    const productSell = saleOf(productPrice)
    const revenue = outputQty * productSell
    const tax = revenue * ((salesTax + broker) / 100)
    const totalCost = materialCost + jobCost
    const profit = revenue - tax - totalCost
    const time =
      details.time *
      runs *
      (1 - effectiveTe / 100) *
      (1 - place.time / 100) *
      (1 - rigTeBonus / 100) *
      (isReaction ? reactionTimeFactor(skill(REACTIONS)) : jobTimeFactor(skill(INDUSTRY), skill(ADVANCED_INDUSTRY)))

    body = (
      <>
        <div className="stats-row">
          <Stat label="Себестоимость" value={fmtIsk(totalCost, true)} sub={`за ед. ${fmtIsk(totalCost / outputQty, true)}`} />
          <Stat
            label={`Продажа ${fmtNum(outputQty)} шт (Jita sell)`}
            value={fmtIsk(revenue, true)}
            sub={<SaleNote p={productPrice} fallback={`налог и брокерская ${fmtIsk(tax, true)}`} />}
          />
          <Stat
            label="Прибыль"
            value={<span className={profit >= 0 ? 'good' : 'bad'}>{fmtIsk(profit, true)}</span>}
            sub={totalCost ? `маржа ${fixed((profit / totalCost) * 100, 1)}%` : undefined}
          />
          <Stat label="Время" value={fmtDuration(time * 1000)} sub={`${fmtIsk(profit / Math.max(1, time / 3600), true)} в час`} />
        </div>
        <div className="two-col">
          <Card title={`Материалы (${priceBasis === 'sell' ? 'покупка с рынка по sell' : 'через buy-ордера'})`}>
            <table className="table">
              <thead>
                <tr>
                  <th>Материал</th>
                  <th className="num">Кол-во</th>
                  <th className="num">Цена</th>
                  <th className="num">Сумма</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.typeid}>
                    <td>
                      <TypeLink id={r.typeid} />
                    </td>
                    <td className="num">{fmtNum(r.qty)}</td>
                    <td className="num">
                      {fmtIsk(r.unit)}
                      {r.short > 0 && <div className="warn small">{`${translate('в Jita не хватает')} ${fmtNum(r.short)}`}</div>}
                    </td>
                    <td className="num">{fmtIsk(r.total, true)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td colSpan={3}>Материалы</td>
                  <td className="num">{fmtIsk(materialCost, true)}</td>
                </tr>
              </tbody>
            </table>
          </Card>
          <Card title="Стоимость работы">
            <table className="table compact">
              <tbody>
                <tr>
                  <td>Система</td>
                  <td className="num">
                    <Sec value={sys.security_status} /> {sys.name}
                  </td>
                </tr>
                <tr>
                  <td>Estimated Item Value</td>
                  <td className="num">{fmtIsk(eiv, true)}</td>
                </tr>
                <tr>
                  <td>Индекс стоимости ({isReaction ? 'реакции' : 'производство'})</td>
                  <td className="num">{fixed(costIndex * 100, 2)}%</td>
                </tr>
                <tr>
                  <td>Налог сооружения</td>
                  <td className="num">{facilityTax}%</td>
                </tr>
                <tr>
                  <td>Надбавка SCC</td>
                  <td className="num">{SCC_SURCHARGE * 100}%</td>
                </tr>
                <tr className="total">
                  <td>Стоимость установки</td>
                  <td className="num">{fmtIsk(jobCost, true)}</td>
                </tr>
              </tbody>
            </table>
            <p className="muted small">
              Чертёж: <TypeLink id={details.bpId} icon={false} /> · выход {details.productQuantity} шт за прогон · макс. прогонов на копии: {details.maxRuns}. Данные: SDE CCP.
            </p>
          </Card>
        </div>
        {details.skills.length > 0 && (
          <Card title="Навыки для запуска работы">
            <MissingSkillsBox reqs={details.skillReqs} title="Работа" />
            <div className="small">
              {details.skills.map(([id, lvl]) => (
                <span key={id} className="chip">
                  <TypeLink id={id} icon={false} /> {lvl}
                </span>
              ))}
            </div>
          </Card>
        )}
      </>
    )
  }

  const num = (set: (n: number) => void, min: number, max: number) => (e: ChangeEvent<HTMLInputElement>) =>
    set(Math.max(min, Math.min(max, Number(e.target.value) || 0)))

  return (
    <>
      <Card>
        <div className="calc-form">
          <label className="wide">
            Продукт
            <SearchBox
              placeholder="Например: Rifter, Hobgoblin II, Fernite Carbide"
              search={(q) => searchTypesSde(q, lang)}
              onSelect={setProduct}
              initial={product?.name ?? ''}
              renderItem={(t) => (
                <>
                  <TypeLink id={t.id} />
                  {t.alt && <span className="muted small"> {t.alt}</span>}
                </>
              )}
            />
          </label>
          <label>
            Прогонов
            <input type="number" min={1} value={runs} onChange={num(setRuns, 1, 100000)} />
          </label>
          <label>
            ME
            <input type="number" min={0} max={10} value={me} disabled={isReaction} onChange={num(setMe, 0, 10)} />
          </label>
          <label>
            TE
            <input type="number" min={0} max={20} step={2} value={te} disabled={isReaction} onChange={num(setTe, 0, 20)} />
          </label>
          <label>
            Сооружение
            <select value={facility} onChange={(e) => setFacility(e.target.value as Facility['id'])}>
              {FACILITIES.filter((f) => !!f.reactions === isReaction).map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="rig-field" title="Риги на сокращение материалов и времени; их сила зависит от безопасности системы (null ×2,1, low ×1,9 для производства)">
            Риги ME / TE
            <span className="row rig-pick">
              {(['me', 'te'] as const).map((k) => (
                <select
                  key={k}
                  value={k === 'me' ? rigMe : rigTe}
                  disabled={place.id === 'npc'}
                  onChange={(e) => (k === 'me' ? setRigMe : setRigTe)(Number(e.target.value) as 0 | 1 | 2)}
                >
                  <option value={0}>{`${k.toUpperCase()}: нет`}</option>
                  <option value={1}>{k.toUpperCase()}: Tech I</option>
                  <option value={2}>{k.toUpperCase()}: Tech II</option>
                </select>
              ))}
            </span>
          </label>
          <label>
            Налог сооружения, %
            <input type="number" step={0.05} value={facilityTax} onChange={num(setFacilityTax, 0, 50)} />
          </label>
          <label>
            Налог с продаж, %
            <input type="number" step={0.01} value={salesTax} onChange={num(setSalesTax, 0, 10)} />
          </label>
          <label>
            Брокерская, %
            <input type="number" step={0.01} value={broker} onChange={num(setBroker, 0, 10)} />
          </label>
          <label>
            Цены материалов
            <select value={priceBasis} onChange={(e) => setPriceBasis(e.target.value as 'sell' | 'buy')}>
              <option value="sell">Jita sell</option>
              <option value="buy">Jita buy</option>
            </select>
          </label>
          <label>
            Система производства
            <SearchBox placeholder="Система…" search={searchSystemsSde} onSelect={setSystem} initial={system.name} />
          </label>
        </div>
      </Card>
      {body}
    </>
  )
}

// ---------------- Industry jobs ----------------

interface Job {
  job_id: number
  activity_id: number
  blueprint_type_id: number
  product_type_id?: number
  runs: number
  status: string
  start_date: string
  end_date: string
  facility_id: number
  station_id?: number
  cost?: number
}

const ACTIVITY: Record<number, string> = {
  1: 'Производство',
  3: 'Исследование TE',
  4: 'Исследование ME',
  5: 'Копирование',
  8: 'Изобретение',
  9: 'Реакция',
  11: 'Реакция'
}

function Jobs() {
  const { active } = useApp()
  const now = useTick(1000)
  const { data, error, loading, reload } = useAsync(async () => {
    if (!active) return null
    const jobs = await esi<Job[]>(`/characters/${active.id}/industry/jobs/?include_completed=false`, { characterId: active.id })
    const names = await resolveNames(jobs.flatMap((j) => [j.blueprint_type_id, j.product_type_id ?? 0]))
    return { jobs: jobs.sort((a, b) => a.end_date.localeCompare(b.end_date)), names }
  }, [active?.id])

  if (!active) return <RequireLogin what="производственные работы" />
  if (loading) return <Loading />
  if (!data) return <ErrorBox error={error} />

  return (
    <Card
      title={`Активные работы: ${data.jobs.length}`}
      actions={
        <button className="ghost" onClick={reload}>
          Обновить
        </button>
      }
    >
      {!data.jobs.length ? (
        <Empty>Нет активных работ.</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Чертёж</th>
              <th>Активность</th>
              <th className="num">Прогонов</th>
              <th>Прогресс</th>
              <th className="num">Осталось</th>
            </tr>
          </thead>
          <tbody>
            {data.jobs.map((j) => {
              const start = new Date(j.start_date).getTime()
              const end = new Date(j.end_date).getTime()
              const left = end - now
              return (
                <tr key={j.job_id}>
                  <td>
                    <TypeLink id={j.blueprint_type_id} />
                    {j.product_type_id && j.product_type_id !== j.blueprint_type_id && (
                      <div className="small muted">
                        → <TypeLink id={j.product_type_id} icon={false} />
                      </div>
                    )}
                  </td>
                  <td>{ACTIVITY[j.activity_id] ?? j.activity_id}</td>
                  <td className="num">{j.runs}</td>
                  <td style={{ minWidth: 140 }}>
                    <ProgressBar value={(now - start) / (end - start)} />
                  </td>
                  <td className={`num ${left <= 0 ? 'good' : ''}`}>{left <= 0 ? 'Готово — заберите!' : fmtDuration(left)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </Card>
  )
}

// ---------------- Planetary industry ----------------

interface Colony {
  planet_id: number
  planet_type: string
  solar_system_id: number
  upgrade_level: number
  num_pins: number
  last_update: string
}
interface Pin {
  pin_id: number
  type_id: number
  expiry_time?: string
  install_time?: string
  extractor_details?: { product_type_id?: number; qty_per_cycle?: number; cycle_time?: number }
  schematic_id?: number
}

function Planets() {
  const { active } = useApp()
  const now = useTick(30_000)
  const { data, error, loading, reload } = useAsync(async () => {
    if (!active) return null
    const colonies = await esi<Colony[]>(`/characters/${active.id}/planets/`, { characterId: active.id })
    const details = await Promise.all(
      colonies.map((c) => esi<{ pins: Pin[] }>(`/characters/${active.id}/planets/${c.planet_id}/`, { characterId: active.id }).catch(() => ({ pins: [] as Pin[] })))
    )
    const products = details.flatMap((d) => d.pins.map((p) => p.extractor_details?.product_type_id ?? 0))
    const names = await resolveNames(products)
    // /universe/names/ doesn't resolve planets: each one has its own endpoint.
    await Promise.all(
      colonies.map((c) =>
        esi<{ name: string }>(`/universe/planets/${c.planet_id}/`)
          .then((p) => names.set(c.planet_id, p.name))
          .catch(() => {})
      )
    )
    const systems = await Promise.all(colonies.map((c) => systemInfo(c.solar_system_id)))
    // What each planet makes in an hour: running extractors plus factories (assumed fed), less what its
    // own factories use up; what is left is valued at Jita.
    const schematics = await window.api.sde.piSchematics().catch(() => ({}) as Record<number, PiSchematic>)
    const now = Date.now()
    const nets = details.map((d) => {
      const net = new Map<number, number>()
      const add = (id: number, q: number) => net.set(id, (net.get(id) ?? 0) + q)
      const stopped = d.pins.some((p) => p.extractor_details) && !d.pins.some((p) => p.extractor_details && p.expiry_time && Date.parse(p.expiry_time) > now)
      for (const p of d.pins) {
        const x = p.extractor_details
        if (x?.product_type_id && x.qty_per_cycle && x.cycle_time && p.expiry_time && Date.parse(p.expiry_time) > now) {
          const cycles = p.install_time ? Math.max(1, Math.round((Date.parse(p.expiry_time) - Date.parse(p.install_time)) / 1000 / x.cycle_time)) : 1
          add(x.product_type_id, extractorPerHour(x.qty_per_cycle, x.cycle_time, cycles))
        }
        const s = p.schematic_id ? schematics[p.schematic_id] : undefined
        // Factories on a planet whose extractors have all stopped have nothing to run on.
        if (s?.t && !stopped) {
          const perHour = 3600 / s.t
          add(s.out[0], s.out[1] * perHour)
          for (const [id, q] of s.in) add(id, -q * perHour)
        }
      }
      return net
    })
    const allIds = [...new Set(nets.flatMap((n) => [...n.keys()]))]
    const prices: Map<number, Price> = allIds.length ? await jitaPrices(allIds).then((p) => withSales(p)).catch(() => new Map()) : new Map()
    // The whole pilot: what planets ship to each other counted once, what they lack bought.
    const total = colonyIncome(nets, (id) => saleOf(prices.get(id)), (id) => prices.get(id)?.sell.best ?? 0)
    const list = colonies.map((c, i) => {
      const extractors = details[i].pins.filter((p) => p.extractor_details)
      const expiries = extractors.map((p) => (p.expiry_time ? new Date(p.expiry_time).getTime() : 0))
      const output = [...nets[i]].filter(([, q]) => q > 0.01)
      return {
        ...c,
        output,
        perHour: output.reduce((s, [id, q]) => s + q * saleOf(prices.get(id)), 0),
        name: names.get(c.planet_id) ?? String(c.planet_id),
        system: systems[i],
        extractors,
        products: [...new Set(extractors.map((p) => p.extractor_details?.product_type_id ?? 0).filter(Boolean))],
        expiry: expiries.length ? Math.min(...expiries) : null,
        factories: details[i].pins.filter((p) => p.schematic_id).length
      }
    })
    return { list, total }
  }, [active?.id])

  if (!active) return <RequireLogin what="свои колонии" />
  if (loading) return <Loading />
  if (!data) return <ErrorBox error={error} />
  const sorted = [...data.list].sort((a, b) => (a.expiry ?? Infinity) - (b.expiry ?? Infinity))
  const expired = sorted.filter((c) => c.expiry !== null && c.expiry <= now).length
  // Net across colonies (what planets ship to each other counted once), not the sum of the planets' surpluses.
  const income = data.total

  return (
    <>
      <div className="stats-row">
        <Stat label="Колоний" value={data.list.length} />
        <Stat label="Экстракторы остановлены" value={<span className={expired ? 'bad' : 'good'}>{expired}</span>} />
        <Stat label="Выход в час (Jita sell)" value={fmtIsk(income, true)} sub={`${fmtIsk(income * 24, true)} в сутки, до налогов; перевозка между планетами учтена`} />
      </div>
      <Card
        actions={
          <button className="ghost" onClick={reload}>
            Обновить
          </button>
        }
      >
        {!data.list.length ? (
          <Empty>Колоний нет.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Планета</th>
                <th>Тип</th>
                <th>Добыча</th>
                <th className="num">Фабрик</th>
                <th>Выход в час</th>
                <th className="num">Экстракторы до</th>
                <th className="num">Осталось</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((c) => {
                const left = c.expiry === null ? null : c.expiry - now
                return (
                  <tr key={c.planet_id}>
                    <td>
                      <Sec value={c.system.security_status} /> {c.name}
                    </td>
                    <td className="muted">{c.planet_type}</td>
                    <td>{c.products.length ? c.products.map((p) => <TypeLink key={p} id={p} />) : <span className="muted">—</span>}</td>
                    <td className="num">{c.factories}</td>
                    <td className="small">
                      {c.output.length ? (
                        <>
                          {c.output.map(([id, q]) => (
                            <div key={id}>
                              <TypeLink id={id} size={16} /> <span className="muted">{fmtNum(q)}</span>
                            </div>
                          ))}
                          <b>{fmtIsk(c.perHour, true)}</b>
                        </>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    <td className="num muted">{c.expiry ? fmtDate(new Date(c.expiry).toISOString()) : '—'}</td>
                    <td className={`num ${left !== null && left <= 0 ? 'bad' : left !== null && left < 6 * 3600_000 ? 'warn-text' : ''}`}>
                      {left === null ? '—' : left <= 0 ? 'Остановлены' : fmtDuration(left)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        <p className="muted small">
          ESI обновляет данные колонии только когда вы открываете её в игре. Выход в час — работающие экстракторы и фабрики (если им хватает сырья) минус то, что
          фабрики планеты сами потребляют; оценка по Jita sell до налогов таможни.
        </p>
      </Card>
    </>
  )
}

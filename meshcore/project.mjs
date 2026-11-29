export const nodeIds = ['N01', 'N02', 'N03', 'N04', 'N05', 'N06']
export const battery = Object.freeze({ brand: 'JLJLUP', voltage: 3.7, capacityMah: 3000 })
export const statuses = ['Planned', 'Ordered', 'Received', 'Assembled', 'Bench pass', 'Field ready', 'Deployed', 'Maintenance']
export const categories = ['build', 'placement']
export const tasks = [
  'Identify the board revision and battery label. Verify polarity and panel open-circuit voltage.',
  'Obtain battery and charger datasheets and verify ratings and manufacturer operating limits.',
  'Confirm MeshCore firmware and booster support, US915 settings, antenna gain and authorized RF output.',
  'Bench test peak current, termination, load sharing, USB bypass prevention and low-voltage protection.',
  'Test realistic radio traffic, solar and battery-only endurance, sealing, strain relief and RF.',
  'Record dated test evidence and individual field sign-off. Accept N01 before purchasing the follow-on builds.',
  'Record mounting, deployment, inspections and maintenance.',
]
export const questions = [
  'Identify exact board revision and confirm MeshCore support.',
  'Verify battery model, integrated protection, fit and connector polarity.',
  'Confirm JST PH 2.0 mm cable pin count, length, quantity, mating connector and polarity.',
  'Measure realistic average current and transmit peaks.',
  'Obtain current quotes and count usable existing parts.',
]
const ids = ['P01', 'P02', 'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P09', 'P10', 'P11']
export const spec = {
  node: {
    site: 'text', serial: 'text', status: statuses, batteryModel: 'text', chemistry: 'text',
    batteryVerification: 'long', charging: 'long', polarity: 'text', firmware: 'text', rf: 'text',
    wiring: 'text', mounting: 'text', idleMa: 'nonnegative', txMa: 'nonnegative',
    averageMa: 'positive', usable: 'percent', panelW: 'nonnegative', sunHours: 'sun',
    efficiency: 'percentOptional', maintenanceDue: 'date', notes: 'long',
    installed: 'partIds', checks: 'checks', approveStatus: 'boolean', approveRuntime: 'boolean',
    signoffBy: 'text', signoffDate: 'date', signoffEvidence: 'long',
  },
  part: {
    name: 'required', selected: 'boolean', sku: 'text', supplier: 'text', url: 'url',
    quoteDate: 'date', priceCents: 'integer', initialStock: 'integer', spares: 'integer',
    evidence: 'long', verification: 'text', pinCount: 'integer', length: 'text', allocations: 'allocations',
  },
  order: {
    reference: 'required', date: 'date', evidence: 'long', shippingCents: 'integer',
    taxCents: 'integer', lines: 'lines', payments: 'payments',
  },
  test: {
    name: 'required', result: ['Pending', 'Pass', 'Fail'], value: 'text',
    date: 'date', operator: 'text', evidence: 'long',
  },
  maintenance: {
    name: 'required', date: 'date', operator: 'text', evidence: 'long', nextDue: 'date',
  },
}

export function newPart(id, name = 'Alternative', verification = null, supplier = null, url = null) {
  const retired = ['P04', 'P05', 'P06'].includes(id)
  const qty = retired || id === 'P11' || !ids.includes(id) ? null : 1
  return {
    id, retired, name, verification, supplier, url, selected: !retired && ids.includes(id),
    sku: null, priceCents: null, quoteDate: null, initialStock: null, spares: 0, evidence: null,
    pinCount: null, length: null, allocations: Object.fromEntries(nodeIds.map(node => [node, qty])),
  }
}

export function seed() {
  return {
    schema: 1, battery: { ...battery }, questions: questions.map(() => false),
    nodes: Object.fromEntries(nodeIds.map(id => [id, {
      ...Object.fromEntries(Object.keys(spec.node).map(key => [key, null])),
      id, status: 'Planned', usable: 80, checks: tasks.map(() => false), installed: [],
      approveStatus: false, approveRuntime: false, tests: [], maintenance: [],
    }])),
    parts: Object.fromEntries([
      newPart('P01', 'WisMesh booster kit', 'Proposed', 'Rokland', 'https://store.rokland.com/collections/rakwireless-products/products/wismesh-high-power-booster-starter-kit-with-nrf52840-sx1262-and-sky66122-pa-for-extended-meshtastic-range'),
      newPart('P02', 'Solar panel 920433', 'Verify Voc and winter yield', 'Rokland', 'https://store.rokland.com/collections/rakwireless-products/products/rakwireless-solar-panel-with-jst-1-5-connector-large-5-5-x-3-5-inch-sku-920433'),
      newPart('P03', 'JLJLUP battery, 3.7 V / 3000 mAh', 'Verify fit and current'),
      ...ids.slice(3, 6).map(id => newPart(id, 'Retired part')),
      newPart('P07', 'Fuse / holder', 'Size to verified wire and load'),
      newPart('P08', 'Connector / harness', 'Verify pitch, polarity and current'),
      newPart('P09', 'Mounting / strain relief', 'Noncompressive battery cradle'),
      newPart('P10', 'Enclosure / glands / antenna / surge / mount', 'Inventory existing parts'),
      newPart('P11', 'JST PH 2.0 mm male cables', 'Confirm pin count, length, mating connector and polarity'),
    ].map(part => [part.id, part])),
    orders: [], photos: [],
  }
}

export class Invalid extends Error {}
const need = (condition, message) => { if (!condition) throw new Invalid(message) }
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
export const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
const numeric = (value, min, max = 1e7) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const integer = (value, max = 1e9) => Number.isSafeInteger(value) && value >= 0 && value <= max
const shape = (value, keys) => record(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))

function validateFields(row, rules, extra = [], partIds = []) {
  need(shape(row, [...Object.keys(rules), ...extra]), 'Unexpected or missing record fields.')
  for (const [key, rule] of Object.entries(rules)) {
    const value = row[key]
    let valid
    if (Array.isArray(rule)) valid = rule.includes(value)
    else switch (rule) {
      case 'boolean': valid = typeof value === 'boolean'; break
      case 'checks': valid = booleanList(value, tasks.length); break
      case 'integer': valid = value === null || integer(value, key.endsWith('Cents') ? 1e7 : 100000); break
      case 'positive': valid = value === null || numeric(value, 0.000001); break
      case 'nonnegative': valid = value === null || numeric(value, 0); break
      case 'sun': valid = value === null || numeric(value, 0, 24); break
      case 'percent': valid = numeric(value, 0.000001, 100); break
      case 'percentOptional': valid = value === null || numeric(value, 0.000001, 100); break
      case 'date': valid = value === null || validDate(value); break
      case 'url': valid = value === null || (typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value) && value.length <= 2048 && URL.canParse(value)); break
      case 'required': valid = typeof value === 'string' && value.trim().length > 0 && value.length <= 250; break
      case 'partIds': valid = Array.isArray(value) && value.length <= 100 && new Set(value).size === value.length && value.every(id => partIds.includes(id)); break
      case 'allocations': valid = shape(value, nodeIds) && Object.values(value).every(qty => qty === null || integer(qty, 100000)); break
      case 'lines': valid = orderLines(value, partIds); break
      case 'payments': valid = payments(value); break
      default: valid = value === null || (typeof value === 'string' && value.length <= (rule === 'long' ? 4000 : 250))
    }
    need(valid, 'Invalid value for ' + key + '.')
  }
}

const booleanList = (value, length) => Array.isArray(value) && value.length === length && value.every(item => typeof item === 'boolean')
const collection = (value, max, check) => Array.isArray(value) && value.length <= max && value.every(check)
const unique = entries => new Set(entries.map(({ id }) => id)).size === entries.length
const orderLines = (value, partIds) => collection(value, 100, line => shape(line, ['partId', 'qty', 'received', 'priceCents'])
  && partIds.includes(line.partId) && integer(line.qty, 10000) && line.qty > 0
  && integer(line.received, line.qty) && integer(line.priceCents, 1e7))
  && new Set(value.map(line => line.partId)).size === value.length
const payments = value => collection(value, 100, payment => shape(payment, ['reference', 'date', 'cents'])
  && typeof payment.reference === 'string' && payment.reference.trim().length > 0 && payment.reference.length <= 250
  && validDate(payment.date) && integer(payment.cents, 1e7))
  && new Set(value.map(payment => payment.reference)).size === value.length
export const photoLimits = { bytes: 5 * 1024 * 1024, total: 30 * 1024 * 1024, perCategory: 10 }

export function validateProject(project) {
  need(shape(project, ['schema', 'battery', 'nodes', 'parts', 'orders', 'photos', 'questions']) && project.schema === 1, 'Unrecognized project data. Review the source export before importing.')
  need(shape(project.battery, Object.keys(battery)) && Object.keys(battery).every(key => project.battery[key] === battery[key]), 'Incompatible battery configuration. Review this import.')
  need(shape(project.nodes, nodeIds), 'Exactly N01 through N06 are required.')
  need(record(project.parts) && ids.every(id => Object.hasOwn(project.parts, id)) && Object.keys(project.parts).length <= 100, 'Required parts or retired IDs are missing.')
  const partIds = Object.keys(project.parts)
  for (const [id, part] of Object.entries(project.parts)) {
    validateFields(part, spec.part, ['id', 'retired'])
    const retired = ['P04', 'P05', 'P06'].includes(id)
    need((ids.includes(id) || /^ALT-[a-f0-9]{12}$/.test(id)) && part.id === id && part.retired === retired && !(retired && part.selected), 'Retired IDs must stay out of active purchasing.')
    if (id === 'P03') need(part.selected && part.name === 'JLJLUP battery, 3.7 V / 3000 mAh'
      && nodeIds.every(node => part.allocations[node] === 1), 'The fixed JLJLUP battery is required once per node.')
    if (id === 'P11') need(part.name === 'JST PH 2.0 mm male cables', 'P11 identifies the JST PH 2.0 mm male cables.')
  }
  for (const id of nodeIds) {
    const node = project.nodes[id]
    validateFields(node, spec.node, ['id', 'tests', 'maintenance'], partIds)
    need(node.id === id, 'Node ID does not match its record.')
    if (['Field ready', 'Deployed'].includes(node.status)) {
      need(node.signoffBy?.trim() && node.signoffDate && node.signoffEvidence?.trim(), 'Field readiness requires dated sign-off and evidence.')
    }
    for (const kind of ['test', 'maintenance']) {
      const rows = kind === 'test' ? node.tests : node.maintenance
      need(collection(rows, 250, row => record(row) && uuid(row.id)) && unique(rows), 'Invalid node history.')
      for (const row of rows) validateFields(row, spec[kind], ['id'])
    }
  }
  need(collection(project.orders, 200, row => record(row) && uuid(row.id)) && unique(project.orders), 'Invalid order records.')
  for (const order of project.orders) validateFields(order, spec.order, ['id'], partIds)
  need(booleanList(project.questions, questions.length), 'Invalid open questions.')
  need(collection(project.photos, 250, photo => shape(photo, [
    'id', 'nodeId', 'category', 'name', 'type', 'size', 'caption', 'date', 'uploader', 'uploadedAt', 'revision', 'approved', 'removed',
  ]) && uuid(photo.id) && nodeIds.includes(photo.nodeId) && categories.includes(photo.category)
    && typeof photo.name === 'string' && photo.name.length > 0 && photo.name.length <= 250
    && ['image/jpeg', 'image/png', 'image/webp'].includes(photo.type) && integer(photo.size, photoLimits.bytes) && photo.size > 0
    && typeof photo.caption === 'string' && photo.caption.length <= 500 && (photo.date === null || validDate(photo.date))
    && typeof photo.uploader === 'string' && photo.uploader.length <= 250
    && typeof photo.uploadedAt === 'string' && Number.isFinite(Date.parse(photo.uploadedAt))
    && integer(photo.revision) && photo.revision > 0 && typeof photo.approved === 'boolean'
    && typeof photo.removed === 'boolean' && !(photo.removed && photo.approved)) && unique(project.photos), 'Invalid photo metadata.')
  need(project.photos.reduce((total, photo) => total + photo.size, 0) <= photoLimits.total, 'Project photo storage limit reached, including recoverable photos.')
  for (const node of nodeIds) for (const category of categories) {
    need(project.photos.filter(photo => photo.nodeId === node && photo.category === category && !photo.removed).length <= photoLimits.perCategory, 'Gallery photo limit reached.')
  }
  return project
}

export function runtime(node) {
  const hours = node.averageMa > 0 && node.usable > 0 && node.usable <= 100
    ? battery.capacityMah * node.usable / 100 / node.averageMa : null
  const load = hours === null ? null : battery.voltage * node.averageMa / 1000 * 24
  const solar = [node.panelW, node.sunHours, node.efficiency].every(value => Number.isFinite(value))
    ? node.panelW * node.sunHours * node.efficiency / 100 : null
  const net = load === null || solar === null ? null : solar - load
  return {
    hours, days: hours === null ? null : hours / 24, load, solar,
    deficit: net === null ? null : Math.max(0, -net),
    rechargeDays: net > 0 ? (battery.capacityMah / 1000 * battery.voltage * node.usable / 100) / net : null,
  }
}

export function purchasing(project) {
  const lines = Object.values(project.parts).filter(part => !part.retired).map(part => {
    const allocations = Object.values(part.allocations)
    const required = allocations.includes(null) || part.spares === null ? null : allocations.reduce((a, b) => a + b, part.spares)
    const buy = required === 0 ? 0 : required === null || part.initialStock === null ? null : Math.max(0, required - part.initialStock)
    const orders = project.orders.flatMap(order => order.lines.filter(line => line.partId === part.id))
    const ordered = orders.reduce((sum, line) => sum + line.qty, 0)
    const received = orders.reduce((sum, line) => sum + line.received, 0)
    const estimate = buy === 0 ? 0 : buy === null || part.priceCents === null ? null : buy * part.priceCents
    return { id: part.id, selected: part.selected, required, buy, ordered, received, remaining: buy === null ? null : Math.max(0, buy - ordered), estimate }
  })
  let grand = 0
  let actual = 0
  let outstanding = 0
  let incomplete = false
  let unknownCommitment = false
  for (const line of lines.filter(line => line.selected)) {
    grand += line.estimate ?? 0
    incomplete ||= line.estimate === null
  }
  for (const order of project.orders) {
    const paid = order.payments.reduce((sum, payment) => sum + payment.cents, 0)
    actual += paid
    if (order.shippingCents === null || order.taxCents === null) {
      incomplete = true
      unknownCommitment = true
      continue
    }
    const fees = order.shippingCents + order.taxCents
    grand += fees
    outstanding += order.lines.reduce((sum, line) => sum + line.qty * line.priceCents, fees) - paid
  }
  return { lines, grand: incomplete ? null : grand, perNode: incomplete ? null : grand / 6, actual, outstanding: unknownCommitment ? null : outstanding }
}

export function visitorView(project) {
  return {
    battery,
    nodes: nodeIds.map(id => {
      const node = project.nodes[id]
      const result = { id, pilot: id === 'N01', photos: [] }
      if (node.approveStatus) {
        result.status = node.status
        result.progress = { completed: node.checks.filter(Boolean).length, total: node.checks.length }
      }
      if (node.approveRuntime) {
        const { hours, days } = runtime(node)
        result.runtime = { hours, days, averageMa: node.averageMa, usable: node.usable }
      }
      return result
    }).map(node => ({ ...node, photos: project.photos.filter(photo => photo.nodeId === node.id && photo.approved && !photo.removed)
      .map(({ id, category, caption, date, revision }) => ({ id, category, caption, date, revision })) })),
  }
}

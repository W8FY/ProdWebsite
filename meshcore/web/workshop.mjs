import { battery, categories, newPart, nodeIds, purchasing, questions, runtime, spec, tasks } from './project.mjs'
import { btn, card, el, field, fields, hint, link, pick, schemaFields, table, valueOf } from './forms.mjs'

const api = '/meshcore/api/'
const $ = id => document.getElementById(id)
const owner = /^\/(?:meshcore\/)?admin\/?$/.test(location.pathname)
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const precision = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const measure = (value, unit) => value === null || value === undefined ? 'Pending' : precision.format(value) + ' ' + unit
const money = value => value === null ? 'Incomplete' : currency.format(value / 100)
let snapshot
let sourceArchiveAvailable = false
let nodeId = nodeIds[0]
let currentSection = 'Node workspace'
let currentPart = 'P01'
let orderId = null
let purchasingView = 'Shopping list'
let busy = false
let dirty = false
const editedForms = new Set()

const status = (message, isError = false) => {
  $('status').textContent = message
  $('status').classList.toggle('error', isError)
}
const sayPending = value => value === null || value === undefined ? 'Pending' : value
const node = () => snapshot.project.nodes[nodeId]
const message = error => status(error.message, true)

async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(api + path, { method, body, headers: { 'X-MeshCore-Request': '1', ...headers } })
  if (response.status === 401) {
    location.assign('/meshcore/sign-in/?return=' + (owner ? 'admin' : 'tracker'))
    throw new Error('Session ended. Sign in to continue.')
  }
  if (!response.ok) {
    const { error } = await response.json()
    throw new Error(error)
  }
  return response.status === 204 ? null : response.json()
}
async function load() {
  snapshot = owner ? await request('project') : { project: await request('visitor') }
  sourceArchiveAvailable = snapshot.sourceArchiveAvailable === true
  if (!owner && snapshot.project.publicTracker) {
    $('logout').hidden = !snapshot.project.canManage
    if (!snapshot.project.canManage && !$('owner-sign-in-link')) {
      const signInLink = link('Owner sign-in', '/meshcore/admin', 'btn')
      signInLink.id = 'owner-sign-in-link'
      $('page-actions').append(signInLink)
    }
  }
  if (!owner && snapshot.project.canManage && !$('owner-workshop-link')) {
    const ownerLink = link('Owner workshop', '/meshcore/admin', 'btn')
    ownerLink.id = 'owner-workshop-link'
    $('page-actions').append(ownerLink)
  }
  dirty = false
  editedForms.clear()
  render()
}
function permitNavigation() {
  return !busy && (!dirty || window.confirm('Leave these unsaved changes?'))
}
function navigate(change) {
  if (!permitNavigation()) return
  dirty = false
  editedForms.clear()
  change()
  status('')
  render()
}
async function run(job, saving = 'Saving…') {
  if (busy) return
  busy = true
  $('workspace').setAttribute('inert', '')
  status(saving)
  try { await job() }
  catch (error) { message(error) }
  finally {
    busy = false
    $('workspace').removeAttribute('inert')
  }
}
async function patch(action, { id, nodeId, values } = {}) {
  await run(async () => {
    snapshot = await request('project', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision: snapshot.revision, action, id, nodeId, values }),
    })
    dirty = false
    editedForms.clear()
    render()
    status('Saved · revision ' + snapshot.revision)
  })
}
function editor(content, submit, label = 'Save changes', { oninput } = {}) {
  return el('form', {
    class: 'stack',
    oninput: event => {
      dirty = true
      editedForms.add(event.currentTarget)
      status('Unsaved changes')
      if (oninput) oninput(event.currentTarget)
    },
    onsubmit: event => {
      event.preventDefault()
      if ([...editedForms].some(form => form !== event.currentTarget)
        && !window.confirm('Save this section and discard unsaved changes in the other sections?')) return
      try { submit(event.currentTarget) }
      catch (error) { message(error) }
    },
  }, content, el('button', { type: 'submit', class: 'btn primary' }, label))
}
function tabs() {
  const sections = owner ? {
    'Node workspace': workspace,
    'Parts & purchasing': parts,
    'Build & testing': tests,
    'Photos': photos,
    'Wiring & questions': wiring,
    'Maintenance': maintenance,
    'Access & history': access,
  } : { 'Node workspace': visitor, Photos: photos }
  $('tabs').replaceChildren(...Object.keys(sections).map(name =>
    btn(name, () => navigate(() => { currentSection = name }), {
      class: 'section-tab', 'aria-pressed': name === currentSection ? 'true' : 'false',
    })))
  $('selector').hidden = !['Node workspace', 'Build & testing', 'Maintenance', 'Photos', 'Access & history'].includes(currentSection)
  $('selector').replaceChildren(...nodeIds.map(id => el('button', {
    type: 'button', class: 'node', 'aria-pressed': id === nodeId ? 'true' : 'false',
    onclick: () => navigate(() => { nodeId = id }),
  }, id, el('small', {}, id === 'N01' ? 'Pilot' : 'Follow-on'))))
  return sections[currentSection]()
}
function metric(label, value, detail) {
  return el('div', { class: 'metric' }, el('small', {}, label), el('strong', {}, value), el('p', {}, detail))
}
function render() {
  const metrics = [
    metric('Fleet size', '6 nodes', 'N01 pilot + 5 follow-on builds'),
    metric('Fixed battery per node', '3,000 mAh', 'JLJLUP · 3.7 V · 11.1 Wh'),
  ]
  if (owner) {
    metrics.push(metric('Field ready or deployed', Object.values(snapshot.project.nodes)
      .filter(node => ['Field ready', 'Deployed'].includes(node.status)).length + ' / 6', 'Dated sign-off required'))
    metrics.push(metric('Fleet estimate', money(purchasing(snapshot.project).grand), 'Selected parts, shipping and tax'))
  }
  $('metrics').replaceChildren(...metrics)
  $('workspace').replaceChildren(tabs())
  $('workspace').setAttribute('aria-busy', 'false')
}
const nodeLabels = {
  status: 'Build status', site: 'Site / location', serial: 'Serial number',
  firmware: 'Firmware', rf: 'RF configuration', wiring: 'Wiring revision', mounting: 'Mounting',
  batteryModel: 'Exact battery model', chemistry: 'Battery chemistry', batteryVerification: 'Battery fit and protection evidence',
  charging: 'Charging configuration', polarity: 'Connector polarity', maintenanceDue: 'Maintenance due', notes: 'Build notes',
}
const measurementLabels = {
  averageMa: 'Average battery current (mA)', usable: 'Usable capacity (%)', idleMa: 'Idle current (mA)', txMa: 'TX current (mA)',
  panelW: 'Panel output (W)', sunHours: 'Winter peak sun hours', efficiency: 'Solar efficiency (%)',
}
function batterySpecs() {
  return el('div', { class: 'fixed' }, el('span', { class: 'eyebrow' }, 'Fixed battery specification'),
    el('strong', {}, battery.brand + ' · 3.7 V · 3,000 mAh'),
    hint('11.1 Wh nominal. Retain manufacturer-integrated protection and follow the battery manufacturer’s charging limits.'))
}
function runtimeOutput(result) {
  return el('div', { class: 'result', 'aria-live': 'polite' },
    el('strong', {}, result?.hours == null ? 'Awaiting valid current measurement' : measure(result.hours, 'hours')),
    result?.days == null ? null : el('span', {}, measure(result.days, 'days') + ' · battery only'))
}
function workspace() {
  const record = node()
  const installed = Object.values(snapshot.project.parts).map(part =>
    field(part.id + ' · ' + part.name, 'installed-' + part.id, 'boolean', record.installed.includes(part.id)))
  const details = card(el('h2', {}, nodeId + ' · ' + (nodeId === 'N01' ? 'Pilot node' : 'Follow-on node')), batterySpecs(),
    editor([
      fields(schemaFields(nodeLabels, spec.node, record)),
      el('details', {}, el('summary', {}, 'Installed parts'), installed),
    ], form => {
      const values = pick(form, Object.keys(nodeLabels))
      values.installed = Object.keys(snapshot.project.parts).filter(id => valueOf(form, 'installed-' + id))
      void patch('node', { id: record.id, values })
    }, 'Save node'))
  const results = el('div')
  const energy = inputs => {
    const result = runtime(inputs)
    return [runtimeOutput(result), el('dl', { class: 'readout' },
      ['Daily load', 'Daily solar yield', 'Daily deficit', 'Recharge from usable depletion'].map((label, index) => {
        const values = [result.load, result.solar, result.deficit, result.rechargeDays]
        return [el('dt', {}, label), el('dd', {}, measure(values[index], index < 3 ? 'Wh' : 'days'))]
      }))]
  }
  results.replaceChildren(...energy(record))
  const power = el('section', { class: 'card runtime' },
    el('h2', {}, 'Battery-only runtime'),
    hint('The planning default is 80% usable capacity. Battery-only runtime assumes zero solar input. The solar estimate uses the inputs below.'),
    editor(fields(schemaFields(measurementLabels, spec.node, record)),
      form => void patch('node', { id: record.id, values: pick(form, Object.keys(measurementLabels)) }), 'Save measurements', {
        oninput: form => results.replaceChildren(...energy(pick(form, Object.keys(measurementLabels)))),
      }),
    results,
    hint('At 80% usable capacity, illustrative battery-only runtimes are 96 hours at 25 mA, 48 hours at 50 mA, and 24 hours at 100 mA.'))
  return el('div', { class: 'layout' }, details, el('aside', { class: 'stack' }, power,
    card(el('h3', {}, 'Pilot first'), hint('Accept N01 before purchasing the five follow-on builds.'))))
}
function visitor() {
  const record = snapshot.project.nodes.find(item => item.id === nodeId)
  return el('div', { class: 'layout' },
    card(el('h2', {}, nodeId + (record.pilot ? ' · Pilot node' : ' · Follow-on node')),
      batterySpecs(), record.status ? el('p', {}, 'Build status · ' + record.status) : hint('Build status is pending approval.'),
      record.progress ? el('p', {}, 'Build progress · ' + record.progress.completed + ' of ' + record.progress.total + ' tasks recorded') : null),
    el('section', { class: 'card runtime' }, el('h2', {}, 'Battery-only runtime'),
      record.runtime ? [runtimeOutput(record.runtime), hint(measure(record.runtime.averageMa, 'mA') + ' average · ' + record.runtime.usable + '% usable capacity')] :
        hint('Runtime is pending approval.')))
}

const partLabels = {
  name: 'Component name', selected: 'Include in purchasing', sku: 'SKU', supplier: 'Supplier', url: 'Supplier link',
  quoteDate: 'Quote date', priceCents: 'Unit price (USD)', initialStock: 'Usable initial stock', spares: 'Spare quantity',
  verification: 'Verification state', evidence: 'Evidence',
}
const orderLabels = { reference: 'Order reference', date: 'Order date', shippingCents: 'Shipping (USD)', taxCents: 'Tax (USD)', evidence: 'Evidence' }
function parts() {
  const project = snapshot.project
  const estimates = purchasing(project)
  const views = ['Shopping list', 'Ordered', 'Received']
  const rows = () => {
    if (purchasingView === 'Ordered') return estimates.lines.filter(line => line.ordered > 0)
    if (purchasingView === 'Received') return estimates.lines.filter(line => line.received > 0)
    return estimates.lines.filter(line => line.selected)
  }
  const summary = card(el('h2', {}, 'Parts & purchasing'),
    hint('Count usable initial stock before ordering. Record incoming stock under orders.'),
    el('div', { class: 'actions' }, views.map(view => btn(view, () => navigate(() => { purchasingView = view }), {
      'aria-pressed': String(purchasingView === view),
    }))),
    table(['Component', 'Required', 'Buy', 'Ordered', 'Received', 'Remaining to order', 'Estimate'], rows().map(row => [
      link(row.id + ' · ' + project.parts[row.id].name, '#part-editor'),
      row.required, row.buy, row.ordered, row.received, row.remaining, row.selected ? money(row.estimate) : 'Excluded',
    ].map((cell, index) => {
      if (index === 0) cell.addEventListener('click', event => {
        event.preventDefault()
        navigate(() => { currentPart = row.id })
        document.getElementById('part-editor')?.scrollIntoView({ block: 'start' })
      })
      return cell
    }))),
    el('div', { class: 'sum' }, [
      ['Fleet estimate', estimates.grand], ['Cost per node', estimates.perNode], ['Paid invoices', estimates.actual], ['Outstanding', estimates.outstanding],
    ].map(([label, amount]) => el('div', {}, el('small', {}, label), el('strong', {}, money(amount))))),
    hint('Shipping and tax are counted once per order. Record zero when an amount is confirmed as zero.'))
  return el('div', { class: 'stack' }, summary, el('div', { class: 'split' }, partEditor(project), orderEditor(project)))
}
function partEditor(project) {
  const part = project.parts[currentPart] ?? newPart('ALT-new')
  const creating = !project.parts[currentPart]
  const locks = part.retired ? ['selected'] : part.id === 'P03' ? ['selected', 'name'] : part.id === 'P11' ? ['name'] : []
  const labels = Object.fromEntries(Object.entries(partLabels).filter(([key]) => !locks.includes(key)))
  if (part.id === 'P11') Object.assign(labels, { pinCount: 'Cable pin count', length: 'Cable length' })
  const jump = field('Part record', 'part-select', [...Object.keys(project.parts).map(id => id + ' · ' + project.parts[id].name), 'Add alternative'],
    creating ? 'Add alternative' : part.id + ' · ' + part.name)
  jump.querySelector('select').onchange = event => {
    const control = event.target
    const next = control.value.split(' · ')[0]
    navigate(() => { currentPart = next })
    if (control.isConnected) control.value = creating ? 'Add alternative' : part.id + ' · ' + part.name
  }
  const output = hint('')
  const calc = values => {
    const preview = { ...project, parts: { ...project.parts, [part.id]: values } }
    const result = purchasing(preview)
    const line = result.lines.find(line => line.id === part.id)
    output.textContent = part.retired ? 'Retired from active purchasing. Historical records remain available.' :
      'Requirement ' + sayPending(line.required) + ' · Buy ' + sayPending(line.buy) + ' · Line ' +
      (values.selected ? money(line.estimate) : 'Excluded') + ' · Fleet ' + money(result.grand)
  }
  const keys = Object.keys(labels)
  const valuesFrom = form => ({
    ...pick(form, keys),
    allocations: part.id === 'P03' ? part.allocations : Object.fromEntries(nodeIds.map(id => [id, valueOf(form, 'allocation-' + id)])),
  })
  calc(part)
  return el('section', { class: 'card', id: 'part-editor' },
    el('h2', {}, 'Parts register'), jump,
    locks.includes('name') ? el('p', {}, part.name) : null,
    editor([fields(schemaFields(labels, spec.part, part)),
      part.url ? link('Open supplier listing', part.url) : null,
      el('h3', {}, 'Allocations'),
      part.id === 'P03' ? hint('One fixed battery per node. Adjust spare quantity separately.') :
        fields(nodeIds.map(id => field(id, 'allocation-' + id, 'integer', part.allocations[id]))), output],
    form => {
      if (creating) void patch('alternative', { values: valuesFrom(form) })
      else void patch('part', { id: part.id, values: valuesFrom(form) })
    }, 'Save part', { oninput: form => calc({ ...part, ...valuesFrom(form) }) }))
}

function orderEditor(project) {
  const selected = project.orders.find(order => order.id === orderId)
  const data = selected ?? { reference: '', date: null, evidence: null, shippingCents: null, taxCents: null, lines: [], payments: [] }
  const choose = el('label', {}, 'Order record', el('select', { onchange: event => {
    const control = event.target
    const next = control.value
    navigate(() => { orderId = next || null })
    if (control.isConnected) control.value = orderId ?? ''
  } }, el('option', { value: '' }, 'New order'), project.orders.map(order => {
    const option = el('option', { value: order.id }, order.reference)
    option.selected = order.id === orderId
    return option
  })))
  let index = 0
  const lineArea = el('div', { class: 'stack' })
  const paymentArea = el('div', { class: 'stack' })
  const append = (area, kind, value) => {
    const i = ++index
    const line = kind === 'line'
    const options = Object.values(project.parts).filter(part => !part.retired || part.id === value.partId)
    const partLabels = options.map(part => part.id + ' · ' + part.name)
    const controls = line ? [
      field('Part', 'partId' + i, partLabels, partLabels.find(label => label.startsWith(value.partId + ' · '))),
      field('Ordered', 'qty' + i, 'integer', value.qty),
      field('Received', 'received' + i, 'integer', value.received ?? 0),
      field('Unit commitment (USD)', 'priceCents' + i, 'cents', value.priceCents),
    ] : [
      field('Invoice or payment reference', 'reference' + i, 'required', value.reference),
      field('Payment date', 'date' + i, 'date', value.date),
      field('Amount paid (USD)', 'cents' + i, 'cents', value.cents),
    ]
    const row = el('div', { class: 'entry', 'data-index': i }, fields(controls),
      btn(line ? 'Remove line' : 'Remove payment', () => {
        row.remove()
        dirty = true
        status('Unsaved changes')
      }))
    for (const input of row.querySelectorAll('input')) input.required = true
    area.append(row)
  }
  data.lines.forEach(line => append(lineArea, 'line', line))
  data.payments.forEach(payment => append(paymentArea, 'payment', payment))
  const add = (area, kind) => {
    append(area, kind, {})
    dirty = true
    status('Unsaved changes')
    area.lastChild.querySelector('input, select').focus()
  }
  return card(el('h2', {}, 'Orders & invoices'), choose,
    editor([fields(schemaFields(orderLabels, spec.order, data)),
      el('h3', {}, 'Order lines'), lineArea, btn('Add order line', () => add(lineArea, 'line')),
      el('h3', {}, 'Paid invoices'), paymentArea, btn('Add payment', () => add(paymentArea, 'payment')),
    ], form => {
      const values = pick(form, Object.keys(orderLabels))
      const readRows = (area, keys) => Array.from(area.children, row => Object.fromEntries(keys.map(key => [key, valueOf(form, key + row.dataset.index)])))
      values.lines = readRows(lineArea, ['partId', 'qty', 'received', 'priceCents']).map(line => ({ ...line, partId: line.partId.split(' · ')[0] }))
      values.payments = readRows(paymentArea, ['reference', 'date', 'cents'])
      void patch('order', { id: selected?.id, values })
    }, 'Save order'))
}

const testLabels = { name: 'Test type', result: 'Result', value: 'Measured value', date: 'Test date', operator: 'Operator', evidence: 'Evidence' }
const signoffLabels = { signoffBy: 'Sign-off operator', signoffDate: 'Sign-off date', signoffEvidence: 'Field sign-off evidence' }
const maintenanceLabels = { name: 'Inspection or service', date: 'Service date', operator: 'Operator', evidence: 'Work and evidence', nextDue: 'Next due date' }
function historyRecords(kind, labels, rows) {
  const recordEditor = record => editor(fields(schemaFields(labels, spec[kind], record)), form => void patch(kind, {
    nodeId, id: record.id, values: pick(form, Object.keys(labels)),
  }), record.id ? 'Save record' : 'Add record')
  return el('div', { class: 'stack' },
    rows.length ? rows.map(row => el('details', { class: 'entry' },
      el('summary', {}, row.name + (row.date ? ' · ' + row.date : '') + (row.result ? ' · ' + row.result : '')),
      recordEditor(row))) : hint('No records yet.'),
    el('details', { class: 'entry' }, el('summary', {}, kind === 'test' ? 'Add a test' : 'Add maintenance'), recordEditor({})))
}
function tests() {
  const record = node()
  const checks = tasks.map((text, index) => field(text, 'check-' + index, 'boolean', record.checks[index]))
  return el('div', { class: 'layout' },
    card(el('h2', {}, 'Build & testing · ' + nodeId), hint(record.checks.filter(Boolean).length + ' of ' + tasks.length + ' tasks recorded'),
      editor(checks, form => void patch('node', { id: nodeId, values: { checks: tasks.map((_, index) => valueOf(form, 'check-' + index)) } }), 'Save checklist'),
      el('h3', {}, 'Individual tests'), historyRecords('test', testLabels, record.tests)),
    card(el('h2', {}, 'Field readiness'),
      hint(nodeId === 'N01' ? 'Review pilot results and record acceptance here before buying follow-on equipment.' : 'Follow-on purchasing stays on hold until N01 is accepted.'),
      editor(fields(schemaFields(signoffLabels, spec.node, record)),
        form => void patch('node', { id: nodeId, values: pick(form, Object.keys(signoffLabels)) }), 'Save sign-off')))
}
function maintenance() {
  const record = node()
  return el('div', { class: 'layout' },
    card(el('h2', {}, 'Maintenance · ' + nodeId), historyRecords('maintenance', maintenanceLabels, record.maintenance)),
    card(el('h2', {}, 'Schedule and mounting'),
      editor(fields(field('Maintenance due', 'maintenanceDue', 'date', record.maintenanceDue),
        field('Mounting details', 'mounting', 'text', record.mounting)),
      form => void patch('node', { id: nodeId, values: pick(form, ['maintenanceDue', 'mounting']) }), 'Save schedule')))
}
function wiring() {
  return el('div', { class: 'layout' },
    card(el('h2', {}, 'Conceptual wiring · Revision B'), hint('Pending hardware verification and assembly approval.'),
      el('div', { class: 'diagram' }, [
        ['Solar panel 920433 candidate', 'Verify open-circuit voltage, winter yield, and the board input limit.'],
        ['On-board charging', 'Verify board revision, polarity, charge current, and load sharing. Keep manufacturer-integrated protections.'],
        ['JLJLUP 3.7 V / 3,000 mAh', 'Use a noncompressive cradle. Verify fit, polarity, and charging limits.'],
      ].map(([name, note]) => el('div', {}, el('strong', {}, name), el('small', {}, note)))),
      hint('The reference photos show RAK3400 and RAK13302 labels, a left-side radio, a flat pouch to the right, and top bulkheads. Baseboard, panel ratings, and original connector remain unverified. Verify fuse sizing and strain relief. Verify Ports A/B pinout before connecting anything.')),
    card(el('h2', {}, 'Open verification questions'),
      editor(questions.map((question, index) => field(question, 'question-' + index, 'boolean', snapshot.project.questions[index])),
        form => void patch('questions', { values: questions.map((_, index) => valueOf(form, 'question-' + index)) }), 'Save questions')))
}

function photoUrl(id, variant) {
  return api + 'media/' + encodeURIComponent(id) + '/' + variant
}
function enlarge(photo) {
  $('large-photo').src = photoUrl(photo.id, 'display')
  $('large-photo').alt = photo.caption || 'Node photograph'
  $('large-caption').textContent = [photo.caption, photo.date].filter(Boolean).join(' · ')
  $('photo-dialog').showModal()
}
function picture(photo) {
  const context = { id: photo.id, nodeId }
  if (photo.removed) return el('div', { class: 'entry' }, el('p', {}, photo.caption || photo.name),
    btn('Recover picture', () => {
      if (permitNavigation()) void patch('photo-recover', context)
    }), ' ', link('Download original', photoUrl(photo.id, 'original')))
  const open = btn('', () => enlarge(photo), { class: 'photoopen', 'aria-label': 'Enlarge ' + (photo.caption || photo.name || 'node photo') })
  open.replaceChildren(el('img', {
    src: photoUrl(photo.id, 'thumbnail'), alt: photo.caption || 'Node photograph', loading: 'lazy',
  }))
  return el('article', { class: 'photoitem' }, open,
    photo.caption ? el('p', {}, photo.caption) : null,
    photo.date ? el('p', { class: 'hint' }, el('time', { datetime: photo.date }, photo.date)) : null,
    owner ? [
      editor([field('Caption', 'caption', 'caption', photo.caption), field('Photo date (optional)', 'date', 'date', photo.date)],
        form => void patch('photo', { ...context, values: pick(form, ['caption', 'date']) }), 'Save caption and date'),
      el('div', { class: 'actions' },
        btn(photo.approved ? 'Withdraw approval' : 'Approve picture', () => {
          if (!permitNavigation() || (!photo.approved && !window.confirm('Approve the saved photo, caption, and date for authorized tracker visitors? Check that the visible scene and caption keep the site private.'))) return
          void patch('photo-approval', { ...context, values: { approved: !photo.approved } })
        }),
        btn('Remove picture', () => {
          if (permitNavigation() && window.confirm('Remove this picture from the gallery? You can recover it later.')) void patch('photo-remove', context)
        })),
      link('Download original', photoUrl(photo.id, 'original')),
      hint(photo.approved ? 'Approved for allowed tracker visitors.' : 'Private to the owner.'),
    ] : null)
}
async function upload(files, category, target) {
  await run(async () => {
    const errors = []
    let added = 0
    let fatal = false
    for (const file of files) {
      if (fatal) break
      try {
        snapshot = await request('photo', { method: 'POST', body: file, headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-MeshCore-Revision': String(snapshot.revision),
          'X-MeshCore-Node': target,
          'X-MeshCore-Category': category,
          'X-MeshCore-Filename': encodeURIComponent(file.name),
        } })
        added++
      } catch (error) {
        errors.push(file.name + ' – ' + error.message)
        fatal = /another tab or device|session ended/i.test(error.message)
      }
    }
    dirty = false
    editedForms.clear()
    render()
    status(added + (added === 1 ? ' picture added.' : ' pictures added.') + (errors.length ? ' ' + errors.join(' ') : ''), errors.length > 0)
  }, 'Uploading pictures for ' + target + '…')
}
function photos() {
  const items = owner ? snapshot.project.photos.filter(photo => photo.nodeId === nodeId) :
    snapshot.project.nodes.find(node => node.id === nodeId).photos
  return el('div', { class: 'stack' },
    el('div', {}, el('h2', {}, 'Build & placement photos · ' + nodeId), owner ?
      hint('Upload still JPEG, PNG or WebP from any file picker. Limit 5 MiB per photo, 10 per gallery, and 30 MiB across current and recoverable project photos. Pictures start private.') : null),
    categories.map(category => {
      const name = category === 'build' ? 'During the build' : 'Final placement'
      const input = el('input', {
        type: 'file', multiple: '', accept: 'image/jpeg,image/png,image/webp',
        onchange: event => {
          const files = [...event.target.files]
          event.target.value = ''
          if (files.length && permitNavigation()) void upload(files, category, nodeId)
        },
      })
      const active = items.filter(photo => photo.category === category && !photo.removed)
      const removed = items.filter(photo => photo.category === category && photo.removed)
      return card(el('div', { class: 'photoheader' },
        el('div', {}, el('h2', {}, name), hint(category === 'build' ? 'Wiring, assembly and bench tests.' : 'Mounting, antenna, enclosure and solar panel.')),
        owner ? el('label', { class: 'photoinput' }, category === 'build' ? 'Add build pictures' : 'Add placement pictures', input) : null),
      el('div', { class: 'photogrid' }, active.length ? active.map(picture) :
        el('p', { class: 'emptyphoto' }, owner ? 'No pictures in this gallery yet.' : 'No approved pictures in this gallery.')),
      owner && removed.length ? el('details', {}, el('summary', {}, 'Recoverable pictures'), removed.map(picture)) : null)
    }))
}

function access() {
  const record = node()
  const history = el('div', {}, hint('Loading change history…'))
  request('history').then(entries => history.replaceChildren(entries.length ? table(
    ['Revision', 'Operation', 'Editor', 'Saved at'],
    entries.map(entry => [entry.revision, entry.action, entry.editor, new Date(entry.changedAt).toLocaleString()]),
  ) : hint('No changes recorded.'))).catch(error => history.replaceChildren(hint(error.message)))
  const importer = el('input', { name: 'backup', type: 'file', required: '', accept: '.json,application/json' })
  return el('div', { class: 'split' },
    card(el('h2', {}, 'Visitor approvals · ' + nodeId),
      hint('When public viewing is enabled, anyone can see approved status, build progress, runtime and gallery pictures without signing in. Private notes, locations, serial numbers and purchasing stay owner-only. After editing status or progress, approve it here again.'),
      el('dl', { class: 'readout' }, el('dt', {}, 'Saved status'), el('dd', {}, record.status),
        el('dt', {}, 'Saved runtime'), el('dd', {}, measure(runtime(record).hours, 'hours'))),
      editor([
        field('Approve saved status', 'approveStatus', 'boolean', record.approveStatus),
        field('Approve saved runtime and measurement', 'approveRuntime', 'boolean', record.approveRuntime),
      ], form => void patch('approval', { id: nodeId, values: pick(form, ['approveStatus', 'approveRuntime']) }), 'Save approvals'),
      link('Open read-only tracker', '/meshcore/tracker/'), el('h3', {}, 'Recent changes'), history),
    card(el('h2', {}, 'Private backups'),
      hint('JSON includes records, change history and original pictures. CSV contains a tabular record export.'),
      el('div', { class: 'actions' }, exportLinks()),
      sourceArchiveAvailable ? link('Download original source archive', api + 'source.json') : null,
      el('h3', {}, 'Restore a JSON backup'),
      hint('Restore replaces the current records and clears restored visitor approvals. The server backs up the current project before applying a restore.'),
      editor(el('label', {}, 'Select project backup', importer), () => {
        if (!window.confirm('Restore this backup and replace the current project records?')) return
        void run(async () => {
          snapshot = await request('restore', { method: 'POST', body: importer.files[0], headers: {
            'Content-Type': 'application/json', 'X-MeshCore-Revision': String(snapshot.revision),
          } })
          dirty = false
          editedForms.clear()
          render()
          status('Backup restored · revision ' + snapshot.revision)
        }, 'Restoring backup…')
      }, 'Restore project')))
}
const exportLinks = () => [link('JSON backup', api + 'export.json', 'btn'), link('CSV export', api + 'export.csv', 'btn')]

$('access-label').textContent = owner ? 'Owner workshop' : 'Read-only tracker'
if (owner) $('page-actions').append(btn('Reload saved data', () => {
  if (permitNavigation()) void run(load, 'Reloading…').then(() => { if (!$('status').classList.contains('error')) status('Loaded saved data.') })
}), ...exportLinks())
$('print').onclick = () => window.print()
$('logout').onclick = async () => {
  if (!permitNavigation()) return
  try {
    await request('sign-out', { method: 'POST' })
    dirty = false
    location.replace('/meshcore/tracker/')
  } catch (error) { message(error) }
}
window.addEventListener('beforeunload', event => {
  if (dirty) event.preventDefault()
})
$('photo-dialog').addEventListener('close', () => $('large-photo').removeAttribute('src'))
// Always revalidate a history-restored page after a logout or session expiry.
window.addEventListener('pageshow', event => { if (event.persisted) location.reload() })
load().catch(error => {
  $('workspace').replaceChildren()
  $('workspace').setAttribute('aria-busy', 'false')
  message(error)
})

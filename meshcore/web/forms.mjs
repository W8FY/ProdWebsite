export function el(tag, attrs = {}, ...children) {
  const element = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue
    if (key === 'class') element.className = value
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value)
    else element.setAttribute(key, value)
  }
  element.append(...children.flat(Infinity).filter(child => child !== null && child !== undefined && child !== false))
  return element
}

export const btn = (text, onclick, attrs = {}) => el('button', { type: 'button', class: 'btn', onclick, ...attrs }, text)
export const link = (text, href, className) => el('a', { href, class: className }, text)
export const card = (...children) => el('section', { class: 'card' }, ...children)
export const fields = (...children) => el('div', { class: 'fields' }, ...children)
export const hint = text => el('p', { class: 'hint' }, text)

export function field(label, name, kind, value) {
  let control
  if (Array.isArray(kind)) {
    control = el('select', { name }, kind.map(choice => el('option', { value: choice }, choice)))
    control.value = value ?? kind[0]
  } else {
    const types = { date: 'date', integer: 'number', nonnegative: 'number', positive: 'number', percent: 'number',
      percentOptional: 'number', sun: 'number', cents: 'number', boolean: 'checkbox', url: 'url' }
    const type = types[kind] ?? 'text'
    const attributes = { name, type, maxlength: kind === 'url' ? 2048 : 250 }
    if (type === 'number') {
      attributes.step = kind === 'integer' ? 1 : kind === 'cents' ? '.01' : 'any'
      attributes.min = ['positive', 'percent', 'percentOptional'].includes(kind) ? '.000001' : 0
      attributes.max = { cents: '100000', percent: 100, percentOptional: 100, sun: 24, integer: 100000 }[kind]
    }
    if (['required', 'percent'].includes(kind)) attributes.required = ''
    if (kind === 'long' || kind === 'caption') control = el('textarea', { name, maxlength: kind === 'caption' ? 500 : 4000 })
    else control = el('input', attributes)
    if (type === 'checkbox') control.checked = Boolean(value)
    else control.value = kind === 'cents' && value !== null && value !== undefined ? (value / 100).toFixed(2) : value ?? ''
    control.dataset.kind = kind
    if (type !== 'date' && type !== 'checkbox' && type !== 'hidden') control.placeholder = 'Pending'
  }
  const className = kind === 'boolean' ? 'check' : kind === 'long' || kind === 'caption' ? 'wide' : ''
  return el('label', { class: className }, kind === 'boolean' ? [control, label] : [label, control])
}

export function valueOf(form, name) {
  const control = form.elements.namedItem(name)
  if (control.type === 'checkbox') return control.checked
  if (control.value === '') return control.dataset.kind === 'caption' ? '' : null
  if (control.type !== 'number') return control.value
  return control.dataset.kind === 'cents' ? Math.round(control.valueAsNumber * 100) : control.valueAsNumber
}

export const pick = (form, names) => Object.fromEntries(names.map(name => [name, valueOf(form, name)]))
export const schemaFields = (labels, schema, values) => Object.entries(labels)
  .map(([key, label]) => field(label, key, key.endsWith('Cents') ? 'cents' : schema[key], values[key]))

export function table(headers, rows) {
  return el('div', { class: 'tablewrap', tabindex: '0', 'aria-label': headers[0] + ' table', role: 'region' },
    el('table', {}, el('thead', {}, el('tr', {}, headers.map(label => el('th', { scope: 'col' }, label)))),
      el('tbody', {}, rows.map(row => el('tr', {}, row.map(cell => el('td', {}, cell ?? 'Pending')))))))
}

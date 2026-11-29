import { randomUUID } from 'node:crypto'
import { Invalid, newPart, spec } from './project.mjs'

const lookup = (rows, id) => {
  if (!Object.hasOwn(rows, id)) throw new Invalid('Record not found.')
  return rows[id]
}
const requireBoolean = value => {
  if (typeof value !== 'boolean') throw new Invalid('Expected a checkbox value.')
  return value
}
function edit(row, values, rules, locked = []) {
  if (!values || Array.isArray(values) || typeof values !== 'object') throw new Invalid('Enter valid record fields.')
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(rules, key) || locked.includes(key)) throw new Invalid('This field cannot be edited here.')
    row[key] = value
  }
}

export function editProject(project, body) {
  const { action, id, nodeId, values } = body
  switch (action) {
    case 'node': {
      const node = lookup(project.nodes, id)
      const before = { ...node }
      edit(node, values, spec.node, ['approveStatus', 'approveRuntime'])
      if (node.status !== before.status || JSON.stringify(node.checks) !== JSON.stringify(before.checks)) node.approveStatus = false
      if (node.averageMa !== before.averageMa || node.usable !== before.usable) node.approveRuntime = false
      break
    }
    case 'approval': {
      const node = lookup(project.nodes, id)
      node.approveStatus = requireBoolean(values?.approveStatus)
      node.approveRuntime = requireBoolean(values?.approveRuntime)
      break
    }
    case 'part': {
      const part = lookup(project.parts, id)
      edit(part, values, spec.part)
      break
    }
    case 'alternative': {
      const key = 'ALT-' + randomUUID().replaceAll('-', '').slice(0, 12)
      project.parts[key] = newPart(key)
      edit(project.parts[key], values, spec.part)
      break
    }
    case 'order':
    case 'test':
    case 'maintenance': {
      const rows = action === 'order' ? project.orders : lookup(project.nodes, nodeId)[action === 'test' ? 'tests' : 'maintenance']
      if (id && !rows.some(row => row.id === id)) throw new Invalid('Record not found.')
      const row = rows.find(row => row.id === id) ?? { id: randomUUID() }
      const previousLines = row.lines
      edit(row, values, spec[action])
      if (action === 'order' && Array.isArray(row.lines)) {
        for (const line of row.lines) {
          if (!project.parts[line?.partId]?.retired) continue
          const previous = previousLines?.find(previous => previous.partId === line.partId)
          if (!previous || line.qty > previous.qty) throw new Invalid('Retired IDs cannot be added to active orders.')
        }
      }
      if (!id) rows.push(row)
      break
    }
    case 'questions':
      project.questions = values
      break
    case 'photo':
    case 'photo-approval':
    case 'photo-remove':
    case 'photo-recover': {
      const photo = project.photos.find(row => row.id === id && row.nodeId === nodeId)
      if (!photo || (photo.removed && action !== 'photo-recover')) throw new Invalid('Photo not found in this gallery.')
      if (action === 'photo') {
        if (photo.caption !== values?.caption || photo.date !== values?.date) photo.approved = false
        photo.caption = values?.caption
        photo.date = values?.date
      } else if (action === 'photo-approval') {
        photo.approved = requireBoolean(values?.approved)
      } else {
        photo.removed = action === 'photo-remove'
        photo.approved = false
      }
      photo.revision++
      break
    }
    default:
      throw new Invalid('Unknown project operation.')
  }
}

export function csvExport(project, estimates) {
  const columns = ['Type', 'Node', 'ID', 'Name', 'Required', 'Buy', 'Ordered', 'Received', 'Remaining', 'Estimate cents', 'Record JSON']
  const rows = [columns]
  for (const node of Object.values(project.nodes)) {
    const { tests, maintenance, ...record } = node
    rows.push(['Node', node.id, node.id, node.status, '', '', '', '', '', '', JSON.stringify(record)])
    for (const [kind, records] of [['Test', tests], ['Maintenance', maintenance]]) {
      for (const row of records) rows.push([kind, node.id, row.id, row.name, '', '', '', '', '', '', JSON.stringify(row)])
    }
  }
  for (const part of Object.values(project.parts)) {
    const line = estimates.lines.find(line => line.id === part.id) ?? {}
    rows.push([part.retired ? 'Retired part' : 'Part', '', part.id, part.name, line.required, line.buy, line.ordered, line.received, line.remaining, line.selected ? line.estimate : '', JSON.stringify(part)])
  }
  for (const [kind, records] of [['Order', project.orders], ['Photo', project.photos]]) {
    for (const row of records) rows.push([kind, row.nodeId, row.id, row.reference ?? row.name, '', '', '', '', '', '', JSON.stringify(row)])
  }
  for (const [name, value] of Object.entries({ grand: estimates.grand, perNode: estimates.perNode, actual: estimates.actual, outstanding: estimates.outstanding })) {
    rows.push(['Purchasing total', '', '', name, '', '', '', '', '', value])
  }
  return rows.map(row => row.map(value => {
    let field = String(value ?? '')
    if (typeof value === 'string' && /^[\s]*[=+@-]|^[\t\r\n]/.test(field)) field = "'" + field
    return '"' + field.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
}

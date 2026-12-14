import seed from '../../shared/catalog.json'
import specsBySku from './comparison-specs.json'

const seedBySku = new Map(seed.map(product => [product.sku, product]))
const fields = {
  Monitors: ['Screen size', 'Resolution', 'Refresh rate', 'Ports'],
  Keyboards: ['Layout', 'Connection', 'Switches'],
  Mice: ['Connection', 'Sensor sensitivity', 'Buttons', 'Weight'],
  'Desk Accessories': ['Dimensions', 'Material'],
  Connectivity: ['Ports or connectors', 'Power', 'Cable length'],
}

export function comparisonSpecs(products) {
  // Seed specs describe the original listing. Vendor edits can invalidate them.
  const productSpecs = products.map(product => {
    const original = seedBySku.get(product.sku)
    if (original?.name === product.name && original.description === product.description && original.category === product.category) {
      return specsBySku[product.sku]
    }
  })

  return (fields[products[0]?.category] ?? [])
    .map(field => [field, productSpecs.map(specs => specs?.[field])])
    .filter(([, values]) => values.some(Boolean))
}

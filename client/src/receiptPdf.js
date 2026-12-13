const width = 595
const height = 842
const margin = 42
const scale = 2
const ink = '#24251f'
const muted = '#626459'
const accent = '#244c34'
const bottom = height - 72

export function deliveryLocationText(location, rtl) {
  return rtl
    ? `${location.wilayatArabic} · ${location.governorateArabic}`
    : `${location.wilayat} · ${location.governorate}`
}

function receiptPages(receipt, { t, money, rtl, productName }) {
  const pages = []
  let context
  let y

  function text(value, x, baseline, { size = 12, weight = 400, color = ink, align = 'start', direction } = {}) {
    context.font = `${weight} ${size}px Arial, sans-serif`
    context.fillStyle = color
    context.direction = direction ?? (rtl ? 'rtl' : 'ltr')
    context.textAlign = (align === 'start') !== rtl ? 'left' : 'right'
    context.fillText(String(value), rtl ? width - x : x, baseline)
  }

  function rule(baseline) {
    context.fillStyle = '#dddfd4'
    context.fillRect(margin, baseline, width - 2 * margin, 1)
  }

  function wrap(value, maxWidth, weight = 400) {
    context.font = `${weight} 12px Arial, sans-serif`
    const lines = []
    let line = ''
    for (const word of String(value).trim().split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word
      if (context.measureText(candidate).width <= maxWidth) {
        line = candidate
        continue
      }
      if (line) lines.push(line)
      line = ''
      for (const part of new Intl.Segmenter().segment(word)) {
        if (line && context.measureText(line + part.segment).width > maxWidth) {
          lines.push(line)
          line = ''
        }
        line += part.segment
      }
    }
    return [...lines, line]
  }

  function detail(label, value, direction) {
    const lines = wrap(value, width - 2 * margin - 138)
    text(t(label), margin, y, { color: muted })
    lines.forEach((line, index) => text(line, margin + 138, y + index * 16, { direction }))
    y += lines.length * 16 + 5
  }

  function beginPage() {
    const canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    context = canvas.getContext('2d')
    context.scale(scale, scale)
    context.fillStyle = '#fff'
    context.fillRect(0, 0, width, height)
    pages.push({ canvas, context })

    text('DeskKit', margin, 54, { size: 17, weight: 700, color: accent, direction: 'ltr' })
    text(t('Order receipt'), margin, 88, { size: 26, weight: 700 })
    y = 120
    detail('Order', receipt.orderId, 'ltr')
    if (pages.length === 1) {
      detail('Full name', receipt.name)
      detail('Phone number', receipt.phone, 'ltr')
      if (receipt.location) detail('Delivery location', deliveryLocationText(receipt.location, rtl))
      detail('Payment', t(receipt.paidOnline ? 'Paid online (test)' : 'Cash on delivery'))
    }
    y += 13
    text(t('Item'), margin, y, { weight: 700 })
    text(t('Quantity'), 426, y, { weight: 700, align: 'end' })
    text(t('Amount'), width - margin, y, { weight: 700, align: 'end' })
    rule(y + 8)
    y += 29
  }

  beginPage()
  for (const [vendor, items] of Object.entries(Object.groupBy(receipt.items, item => item.vendorName))) {
    const vendorLines = wrap(vendor, width - 2 * margin, 700)
    function vendorHeading() {
      vendorLines.forEach(line => {
        text(line, margin, y, { weight: 700, color: accent })
        y += 16
      })
      y += 6
    }

    items.forEach((item, index) => {
      const itemLines = wrap(productName(item), 302)
      const rowHeight = itemLines.length * 16 + 9
      if (y + rowHeight + (index === 0 ? vendorLines.length * 16 + 6 : 0) > bottom) {
        beginPage()
        vendorHeading()
      } else if (index === 0) {
        vendorHeading()
      }
      itemLines.forEach((line, lineIndex) => text(line, margin, y + lineIndex * 16))
      text(item.quantity, 426, y, { align: 'end', direction: 'ltr' })
      text(money(item.unitPrice * item.quantity), width - margin, y, { align: 'end' })
      y += rowHeight
    })
    y += 9
  }

  if (y + 32 > bottom) beginPage()
  rule(y)
  text(t(receipt.paidOnline ? 'Total paid (test)' : 'Total due on delivery'), margin, y + 25, { size: 15, weight: 700 })
  text(money(receipt.total), width - margin, y + 25, { size: 15, weight: 700, align: 'end' })

  return pages.map((page, index) => {
    context = page.context
    if (pages.length > 1) text(`${index + 1} / ${pages.length}`, width - margin, height - 35,
      { color: muted, align: 'end', direction: 'ltr' })
    // Let the browser shape Arabic and mixed-direction names before encoding the page.
    const jpeg = page.canvas.toDataURL('image/jpeg', 0.94).split(',')[1]
    return Uint8Array.from(atob(jpeg), character => character.charCodeAt(0))
  })
}

function imagesToPdf(images) {
  const encoder = new TextEncoder()
  const parts = []
  const offsets = [0]
  let position = 0

  function append(value) {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value
    parts.push(bytes)
    position += bytes.length
  }

  function writeObject(number, ...content) {
    offsets[number] = position
    append(`${number} 0 obj\n`)
    content.forEach(append)
    append('\nendobj\n')
  }

  append('%PDF-1.4\n%âãÏÓ\n')
  writeObject(1, '<< /Type /Catalog /Pages 2 0 R >>')
  const pageReferences = images.map((_, index) => `${3 + index * 3} 0 R`).join(' ')
  writeObject(2, `<< /Type /Pages /Count ${images.length} /Kids [${pageReferences}] >>`)
  images.forEach((jpeg, index) => {
    const page = 3 + index * 3
    const commands = `q ${width} 0 0 ${height} 0 0 cm /Receipt Do Q\n`
    writeObject(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /XObject << /Receipt ${page + 2} 0 R >> >> /Contents ${page + 1} 0 R >>`)
    writeObject(page + 1, `<< /Length ${commands.length} >>\nstream\n${commands}endstream`)
    writeObject(page + 2, `<< /Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream')
  })
  const crossReference = position
  append(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`)
  offsets.slice(1).forEach(offset => append(`${String(offset).padStart(10, '0')} 00000 n \n`))
  append(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${crossReference}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}

export function downloadReceipt(receipt, options) {
  const url = URL.createObjectURL(imagesToPdf(receiptPages(receipt, options)))
  const link = document.createElement('a')
  link.href = url
  link.download = `DeskKit-${receipt.orderId}.pdf`
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

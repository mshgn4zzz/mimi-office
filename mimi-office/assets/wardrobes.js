const wardrobes = (() => {
  const width = 188, height = 172
  const costumes = {
    momo: {fabric:[134,71,55], sleeve:[192,152,119], cuff:[120,66,54]},
    mira: {fabric:[106,116,68], band:[201,171,119], collar:[129,137,88]},
    mei: {fabric:[113,68,85], sleeve:[191,152,127], trim:[207,159,124]},
    mina: {fabric:[56,104,111], collar:[74,123,128], trim:[159,146,109], undershirt:[46,60,63]},
    misa: {fabric:[193,157,126], inset:[88,63,64], undershirt:[88,63,64], rib:true},
    nomi: {fabric:[153,113,66], collar:[174,131,75], strap:[100,64,47]},
    mika: {fabric:[84,100,147], band:[191,181,165], collar:[99,115,159]},
    nika: {fabric:[70,94,59], band:[153,144,100], undershirt:[71,87,59], rib:true},
    mia: {fabric:[162,102,108], sleeve:[210,163,137], cuff:[165,104,101], collar:[173,112,110]},
    nana: {fabric:[55,64,102], collar:[76,85,123], button:[188,136,68], undershirt:[47,49,74]},
    mila: {fabric:[183,148,104], collar:[189,125,57], scarf:[171,103,41], rib:true},
    nemi: {fabric:[82,54,94], collar:[124,86,138], trim:[218,166,100], button:[228,174,113], undershirt:[61,44,69]},
  }
  // Envelopes follow the visible fabric of the registered cels. Color matching
  // inside the envelope leaves face, hands, equipment and line art in place.
  const layouts = {
    work: {neck:[93,122], eyes:[89,72,112,71], sleeve:59, bounds:[[42,100],[54,97],[69,102],[95,102],[114,99],[124,105],[114,158],[49,159],[22,161],[19,148],[25,133],[34,120],[34,110]]},
    done: {neck:[91,124], eyes:[79,73,104,72], front:true, sleeve:59, bounds:[[40,103],[55,101],[76,103],[110,102],[125,110],[114,158],[48,159],[22,162],[20,149],[27,132],[35,119],[34,113]]},
    short: {neck:[84,110], eyes:[84,64,107,63], sleeve:57, bounds:[[40,88],[57,86],[100,89],[109,88],[118,98],[112,149],[39,149],[28,151],[24,143],[27,130],[33,115],[33,101]]},
    crossed: {neck:[84,110], eyes:[84,64,107,63], sleeve:62, bent:true, bounds:[[40,88],[57,86],[100,89],[111,87],[119,101],[112,147],[49,149],[42,144],[38,125],[39,105],[33,103],[33,97]]},
    touch: {neck:[94,122], eyes:[90,72,112,69], sleeve:64, bent:true, bounds:[[44,101],[50,88],[65,87],[67,99],[112,99],[124,107],[115,156],[66,157],[65,142],[53,146],[39,147],[28,141],[26,130],[35,110]]},
    shrug: {neck:[92,124], eyes:[88,71,112,70], sleeve:57, bent:true, bounds:[[43,99],[57,98],[110,100],[125,108],[117,155],[32,157],[22,150],[20,133],[20,120],[33,120],[34,109]]},
    raised: {neck:[92,122], eyes:[79,72,104,71], front:true, sleeve:63, bent:true, bounds:[[43,104],[48,101],[58,103],[65,101],[78,103],[110,102],[118,110],[132,110],[123,116],[115,158],[61,158],[59,153],[45,156],[34,155],[29,147],[25,137],[29,126],[36,109]]},
    phone: {neck:[95,123], eyes:[92,73,114,71], sleeve:63, bent:true, bounds:[[48,99],[53,91],[63,92],[68,102],[111,100],[124,103],[124,115],[116,156],[65,157],[64,137],[59,149],[45,153],[35,150],[31,143],[31,132],[37,123],[39,111]]},
    headset: {neck:[96,124], eyes:[93,74,115,72], sleeve:66, bent:true, bounds:[[49,96],[51,87],[66,87],[69,100],[110,100],[124,103],[124,115],[116,156],[66,157],[64,136],[60,141],[47,147],[37,148],[32,143],[31,130],[39,115],[43,104]]},
    microphone: {neck:[95,124], eyes:[91,75,114,72], sleeve:60, bent:true, prop:[[61,121],[68,118],[76,119],[76,127],[68,144],[65,157],[56,157],[58,139]], bounds:[[48,101],[60,97],[111,99],[124,104],[124,113],[116,156],[69,156],[63,151],[58,151],[53,157],[37,157],[30,153],[28,143],[33,129],[38,123],[38,110],[36,103]]},
    chin: {neck:[102,124], eyes:[87,69,109,66], sleeve:67, bent:true, bounds:[[46,102],[54,99],[63,101],[69,99],[82,103],[113,99],[126,104],[117,156],[66,156],[60,154],[46,157],[38,153],[42,140],[41,130],[43,118]]},
    lean: {neck:[104,120], eyes:[89,65,112,63], sleeve:70, bent:true, bounds:[[51,102],[62,99],[78,100],[91,102],[113,99],[126,104],[119,151],[103,156],[57,156],[53,150],[49,141],[46,126],[47,114]]},
    pencil: {neck:[99,126], eyes:[92,78,114,76], sleeve:65, bent:true, innerLeft:88, prop:[[79,85],[86,86],[85,101],[82,106],[77,104]], bounds:[[47,103],[60,100],[68,101],[81,101],[100,102],[113,101],[125,107],[118,156],[64,158],[59,155],[48,159],[38,157],[35,153],[37,138],[40,127],[43,118]]},
  }
  const frames = new WeakMap()
  const clamp = value => Math.max(0, Math.min(1, value))

  function layoutFor({state, variant, frame} = {}) {
    if (state === 'call') return layouts[['phone','headset','microphone'][variant]]
    if (state === 'thinking') return layouts[['chin','lean','pencil'][variant]]
    if (state === 'blocked') {
      if (variant === 0) return frame ? layouts.crossed : layouts.short
      if (variant === 1 && frame) return layouts.touch
      if (variant === 2 && frame) return layouts.shrug
    }
    if (state === 'done') return variant && frame ? layouts.raised : layouts.done
    return layouts.work
  }

  function contains(bounds, x, y) {
    let inside = false
    for (let i = 0, j = bounds.length - 1; i < bounds.length; j = i++) {
      const [x1, y1] = bounds[j], [x2, y2] = bounds[i]
      if ((y1 > y) !== (y2 > y) && x < x1 + (x2 - x1) * (y - y1) / (y2 - y1)) inside = !inside
    }
    return inside
  }

  function fabricAt(costume, layout, x, y) {
    const [neckX, neckY] = layout.neck
    const seam = y - neckY + Math.abs(x - neckX) * (x < neckX ? .48 : .76)
    const sleeve = x < layout.sleeve + Math.max(0, (y - neckY) * .17) || x > 113
    const acrossSleeve = y - neckY + (x - layout.sleeve) * (layout.bent ? -.32 : .38)
    if (costume.button && Math.abs(x - neckX - 1) < 1.5 && (Math.abs(seam - 12) < 1.6 || Math.abs(seam - 23) < 1.6)) return costume.button
    if (costume.strap && !sleeve && Math.abs(x - neckX + (y - neckY) * 1.06 - 3) < 3) return costume.strap
    if (costume.scarf && seam < 12 + (x - neckX) * .14) return costume.scarf
    if (costume.trim && seam > 2 && seam < 4.5 && !sleeve) return costume.trim
    if (costume.collar && seam < 9 && !sleeve) return costume.collar
    if (costume.inset && !sleeve && Math.abs(x - neckX) < 11 + (y - neckY) * .04) return costume.inset
    if (costume.band && sleeve && ((acrossSleeve > 0 && acrossSleeve < 4) || (acrossSleeve > 8 && acrossSleeve < 11))) return costume.band
    if (costume.cuff && sleeve && acrossSleeve > 26) return costume.cuff
    return sleeve && costume.sleeve ? costume.sleeve : costume.fabric
  }

  function dress(context, role, pose) {
    if (!Object.hasOwn(costumes, role)) return
    const costume = costumes[role]
    const layout = layoutFor(pose) || layouts.work
    const picture = context.getImageData(0, 0, width, height)
    const {data} = picture
    const [neckX, neckY] = layout.neck
    const skin = new Uint8Array(width * height)
    for (let pixel = 84 * width; pixel < 162 * width; pixel++) {
      const i = pixel * 4
      skin[pixel] = data[i + 3] > 170 && data[i] >= 174 && data[i] - data[i + 1] > 27 && data[i + 1] - data[i + 2] > 15
    }
    for (let y = 84; y <= 161; y++) {
      for (let x = 19; x <= 133; x++) {
        const pixel = y * width + x
        const index = pixel * 4
        const red = data[index], green = data[index + 1], blue = data[index + 2]
        if (data[index + 3] < 48 || green - blue < 4) continue
        if (red >= 174) {
          const opening = Math.abs(x - neckX)
          const coverage = clamp(y - neckY + 15 - opening * .26)
          if (costume.undershirt && skin[pixel] && coverage && y <= neckY
              && opening < 18 && x >= (layout.innerLeft ?? neckX - 18)) {
            const shade = (.55 * red + .45 * green - 206) * .68
            for (let channel = 0; channel < 3; channel++) {
              data[index + channel] += (costume.undershirt[channel] + shade - data[index + channel]) * coverage
            }
          }
          continue
        }
        // Keep the original shadow at the edge of raised and typing hands.
        if (red > 100 && (skin[pixel - 1] || skin[pixel + 1] || skin[pixel - width] || skin[pixel + width])) continue
        const brown = red - green - 1.15 * (green - blue)
        const fabricWeight = clamp((brown - 6) / 9) * clamp((red - 26) / 22) * clamp((174 - red) / 30)
        if (!fabricWeight || !contains(layout.bounds, x + .5, y + .5)) continue
        if (layout.prop && contains(layout.prop, x + .5, y + .5)) continue
        const paint = fabricAt(costume, layout, x, y)
        const shade = .25 * red + .55 * green + .20 * blue
        const rib = costume.rib && x % 4 === 1 ? .955 : 1
        for (let channel = 0; channel < 3; channel++) {
          const light = shade < 53 ? paint[channel] * Math.pow(shade / 53, 1.44) : paint[channel] + (shade - 53) * .78
          data[index + channel] += (light * rib - data[index + channel]) * fabricWeight
        }
      }
    }
    context.putImageData(picture, 0, 0)
    if (role === 'nomi' || role === 'mila') spectacles(context, layout, role)
  }

  function spectacles(context, layout, role) {
    const [leftX, leftY, rightX, rightY] = layout.eyes
    const rightRadius = layout.front ? 8.5 : 6.7
    context.save()
    context.globalCompositeOperation = 'source-atop'
    context.lineWidth = 1.28
    context.strokeStyle = role === 'nomi' ? '#53342a' : '#654124'
    context.lineCap = 'round'
    context.beginPath()
    context.ellipse(leftX, leftY, 8.5, 7.8, -.12, 0, Math.PI * 2)
    context.moveTo(rightX + rightRadius, rightY)
    context.ellipse(rightX, rightY, rightRadius, 7.8, .13, 0, Math.PI * 2)
    context.moveTo(leftX + 8.2, leftY - 1.2)
    context.quadraticCurveTo((leftX + rightX) / 2, Math.min(leftY, rightY) - 3.2, rightX - rightRadius + .15, rightY - 1)
    context.moveTo(leftX - 8.1, leftY - 2)
    context.lineTo(leftX - 10.1, leftY - 3.1)
    context.stroke()
    context.restore()
  }

  function frame(source, role, patch = null, overlay = null, pose = {}) {
    if (!patch && !Object.hasOwn(costumes, role)) return source
    const key = `${role}:${pose.state}:${pose.variant}:${pose.frame}:${overlay?.x}:${overlay?.y}`
    let cached = frames.get(source)
    if (!cached) {
      cached = {base:new Map(), patches:new WeakMap()}
      frames.set(source, cached)
    }
    if (patch && !cached.patches.has(patch)) cached.patches.set(patch, new Map())
    const variants = patch ? cached.patches.get(patch) : cached.base
    if (variants.has(key)) return variants.get(key)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', {willReadFrequently:true})
    context.drawImage(source, 0, 0)
    if (patch && overlay) context.drawImage(patch, overlay.x, overlay.y)
    dress(context, role, pose)
    variants.set(key, canvas)
    return canvas
  }

  return {dress, frame}
})()

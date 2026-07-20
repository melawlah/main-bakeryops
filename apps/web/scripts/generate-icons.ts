import sharp from 'sharp'
import { writeFileSync, mkdirSync } from 'fs'
import path from 'path'

// SVG icon — bread loaf silhouette in espresso on a flour-white background,
// with a small brick-oven wheat-stalk accent. Brand colours only, so it reads
// as intentional. Swap the image files later for a real logo — no code change.
const iconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="96" fill="#FDF7F0"/>
  <g transform="translate(256, 256)">
    <ellipse cx="0" cy="30" rx="140" ry="80" fill="#2C1810"/>
    <ellipse cx="0" cy="-20" rx="120" ry="85" fill="#2C1810"/>
    <path d="M -60 -40 Q 0 -80 60 -40" stroke="#FDF7F0" stroke-width="8" fill="none" stroke-linecap="round"/>
    <path d="M -40 -20 Q 0 -55 40 -20" stroke="#FDF7F0" stroke-width="6" fill="none" stroke-linecap="round" opacity="0.6"/>
  </g>
  <g transform="translate(370, 130) rotate(30)">
    <line x1="0" y1="0" x2="0" y2="60" stroke="#C8522A" stroke-width="5" stroke-linecap="round"/>
    <ellipse cx="0" cy="-8" rx="8" ry="14" fill="#C8522A"/>
    <ellipse cx="-10" cy="5" rx="7" ry="12" fill="#C8522A" transform="rotate(-30)"/>
    <ellipse cx="10" cy="5" rx="7" ry="12" fill="#C8522A" transform="rotate(30)"/>
  </g>
</svg>
`

const sizes = [72, 96, 128, 144, 152, 192, 384, 512]

const publicDir = path.join(process.cwd(), 'public')
mkdirSync(publicDir, { recursive: true })

// Write SVG source (used as favicon + includeAssets).
writeFileSync(path.join(publicDir, 'icon.svg'), iconSvg.trim())

for (const size of sizes) {
  await sharp(Buffer.from(iconSvg)).resize(size, size).png().toFile(path.join(publicDir, `icon-${size}.png`))
  console.log(`Generated icon-${size}.png`)
}

// apple-touch-icon (180x180)
await sharp(Buffer.from(iconSvg)).resize(180, 180).png().toFile(path.join(publicDir, 'apple-touch-icon.png'))

// favicon (32x32)
await sharp(Buffer.from(iconSvg)).resize(32, 32).png().toFile(path.join(publicDir, 'favicon-32.png'))

// Maskable icon — full bleed (no rounded corners), safe for Android masking.
const maskableSvg = iconSvg.replace('rx="96"', 'rx="0"')
await sharp(Buffer.from(maskableSvg)).resize(512, 512).png().toFile(path.join(publicDir, 'icon-maskable-512.png'))

console.log('All icons generated successfully')

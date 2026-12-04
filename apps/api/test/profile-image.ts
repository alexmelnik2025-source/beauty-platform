import sharp from 'sharp';

export const sampleImage = (format: 'png' | 'jpeg', width = 8) =>
  sharp({ create: { width, height: 8, channels: 3, background: '#568099' } })
    .toFormat(format)
    .toBuffer();

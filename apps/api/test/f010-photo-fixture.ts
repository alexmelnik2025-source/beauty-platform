import sharp from 'sharp';

// The single-channel PNG fits the upload limit but expands to RGB during resizing.
export function grayscalePhoto() {
  return sharp({
    create: {
      width: 1601,
      height: 1601,
      channels: 3,
      background: 'white',
      noise: { type: 'gaussian', mean: 128, sigma: 60 },
    },
  })
    .toColourspace('b-w')
    .png()
    .toBuffer();
}

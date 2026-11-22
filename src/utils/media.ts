export function getImageUrl(img: string | undefined): string {
  const raw = String(img || '').trim();
  if (!raw) return '';

  if (raw.includes('drive.google.com')) {
    const parts = raw.split('/d/');
    if (parts[1]) {
      const fileId = parts[1].split('/')[0];
      return `https://lh3.googleusercontent.com/d/${fileId}`;
    }
    return raw;
  }

  if (
    raw.startsWith('http://') ||
    raw.startsWith('https://') ||
    raw.startsWith('data:') ||
    raw.startsWith('/')
  ) {
    return raw;
  }

  return `/images/${raw}`;
}

export function getVideoUrl(video: string | undefined): string {
  const raw = String(video || '').trim();
  if (!raw) return '';

  if (raw.includes('drive.google.com')) {
    const parts = raw.split('/d/');
    if (parts[1]) {
      const fileId = parts[1].split('/')[0];
      return `https://drive.google.com/file/d/${fileId}/preview`;
    }
  }
  return raw;
}

export function extractProductImages(imageField: string | undefined): string[] {
  if (!imageField) return [];
  // Handle data URLs (which contain commas inside `data:image/...;base64,...`)
  if (imageField.startsWith('data:')) {
    return imageField
      .split('|||')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return imageField
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

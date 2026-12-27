import * as ImagePicker from 'expo-image-picker';

/** What the server takes with feedback: at most 3 PNG or JPEG pictures of 5 MB each (gokit feedback). */
export const MAX_PICTURES = 3;
export const MAX_PICTURE_BYTES = 5 << 20;

export interface Picture {
  uri: string;
  name: string;
  type: 'image/png' | 'image/jpeg';
}

/**
 * Opens the photo library for up to `room` pictures (no camera; iOS's picker runs outside the app, so
 * there is no permission prompt). HEIC photos come back as JPEG. Resolves the pictures it can send
 * and, when it had to leave one out, why.
 */
export async function pickPictures(room: number): Promise<{ pictures: Picture[]; refused?: string }> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: room > 1,
    selectionLimit: room,
    quality: 0.8,
    exif: false,
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });
  if (result.canceled) return { pictures: [] };
  const pictures: Picture[] = [];
  let refused: string | undefined;
  for (const [i, asset] of result.assets.slice(0, room).entries()) {
    if (asset.fileSize !== undefined && asset.fileSize > MAX_PICTURE_BYTES) {
      refused = 'A picture may be at most 5 MB.';
      continue;
    }
    const png = asset.mimeType === 'image/png';
    pictures.push({ uri: asset.uri, name: `picture-${Date.now()}-${i + 1}.${png ? 'png' : 'jpg'}`, type: png ? 'image/png' : 'image/jpeg' });
  }
  return { pictures, refused };
}

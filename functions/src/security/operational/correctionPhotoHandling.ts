/** Photo association changes only. Never deletes image files or shared copies. */
export type CorrectionPhotoRef = {photoId?: string; refs: string[]};
export function correctionPhotoRef(photo: any): CorrectionPhotoRef {
  return typeof photo === 'string' ? {refs: [photo]} : {
    ...(typeof photo?.photoId === 'string' ? {photoId: photo.photoId} : {}),
    refs: ['uri', 'localUri', 'remoteUrl', 'gsUri', 'storagePath'].map(key => photo?.[key]).filter((v): v is string => typeof v === 'string' && !!v),
  };
}
export function matchesCorrectionPhoto(photo: any, ref: CorrectionPhotoRef): boolean {
  const current = correctionPhotoRef(photo);
  if (current.photoId && ref.photoId) return current.photoId === ref.photoId;
  return current.refs.some(value => ref.refs.includes(value));
}
export function partitionCorrectionPhotos(photos: any, refs: CorrectionPhotoRef[]) {
  const kept: any[] = [], detached: any[] = [];
  for (const photo of Array.isArray(photos) ? photos : [])
    (refs.some(ref => matchesCorrectionPhoto(photo, ref)) ? detached : kept).push(photo);
  return {kept, detached};
}

/** Stale closes and late uploads must enrich archived originals, not reattach
 * them to the corrected ticket. Stored server audit is the authority. */
export function protectCorrectionPhotoAssociations(previous: Record<string, any>, patch: Record<string, any>): Record<string, any> {
  const audit = previous.pickupLocationCorrections;
  if (!Array.isArray(audit) || !audit.some(row => Array.isArray(row.detachedPhotoRefs) && row.detachedPhotoRefs.length)) return patch;
  let photos = Array.isArray(patch.photos) ? patch.photos : null;
  const journal = audit.map(row => {
    if (!photos || !Array.isArray(row.detachedPhotoRefs)) return row;
    const parts = partitionCorrectionPhotos(photos, row.detachedPhotoRefs);
    photos = parts.kept;
    const archived = [...(row.detachedPhotos || [])];
    for (const photo of parts.detached) {
      const ref = correctionPhotoRef(photo), index = archived.findIndex(old => matchesCorrectionPhoto(old, ref));
      if (index < 0) archived.push(photo);
      else if (typeof archived[index] === 'object' && typeof photo === 'object') archived[index] = {...archived[index], ...photo};
    }
    return {...row, detachedPhotos: archived};
  });
  return {...patch, ...(photos ? {photos} : {}), pickupLocationCorrections: journal};
}

SNDF CAMERA STRAIGHT / FULL FRAME FIX

- Attendance camera remains front-facing for staff selfie evidence, but no longer forces a 16:9 landscape stream.
- Camera preview and captured-photo preview use object-fit: contain so portrait/landscape frames are shown fully without cropping or stretching.
- Camera capture continues to draw the complete native video frame at its original aspect ratio.
- Fine and point camera previews also use full-frame contain display.

After deploying, test on the actual phone in portrait orientation. Browser/device camera drivers can still supply rotated frames on some older devices; if that occurs, share a sample captured photo and phone model so the device-specific rotation can be corrected safely.

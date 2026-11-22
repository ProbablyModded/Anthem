export function FontFaceStyles({ faces }: { faces?: Array<{ name: string; url: string }> }) {
  if (!faces || faces.length === 0) return null;
  return (
    <style>
      {faces
        .map(
          (face) => `@font-face {
  font-family: "${face.name.replaceAll('"', '')}";
  src: url("${face.url}");
  font-display: swap;
}`,
        )
        .join('\n')}
    </style>
  );
}

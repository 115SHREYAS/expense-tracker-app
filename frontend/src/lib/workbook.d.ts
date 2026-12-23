declare module "xlsx-populate/browser/xlsx-populate.min.js" {
  const browser: {
    fromDataAsync(
      data: ArrayBuffer,
      options: { password: string },
    ): Promise<{ sheet(n: number): { usedRange(): { value(): unknown[][] } | undefined } }>;
  };
  export default browser;
}

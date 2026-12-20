declare module "pdfmake/build/pdfmake" {
  const pdfMake: {
    addVirtualFileSystem(vfs: Record<string, string>): void;
    addFonts(fonts: Record<string, unknown>): void;
    createPdf(definition: unknown): { getBlob(): Promise<Blob> };
  };
  export default pdfMake;
}

declare module "pdfmake/interfaces" {
  export type Content = any;
  export type TDocumentDefinitions = any;
}

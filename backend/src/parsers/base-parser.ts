export interface ParsedTransaction {
  date: Date;
  description: string;
  amount: number;
  type: "DEBIT" | "CREDIT";
  reference: string;
  balance?: number;
  hash: string;
}

export interface ParseOptions {
  password?: string;
}

export interface BankParser {
  parse(buffer: Buffer, options?: ParseOptions): ParsedTransaction[];
}

import {
  appendOrderToSheet,
  extractSpreadsheetId,
  GOOGLE_SHEETS_SCOPES,
  googleSheetsService,
  type AppendOrdersResult,
  type SpreadsheetMetadata,
} from '../services/googleSheetsService';

export { appendOrderToSheet, extractSpreadsheetId, GOOGLE_SHEETS_SCOPES, googleSheetsService };
export type { AppendOrdersResult, SpreadsheetMetadata };

export const initGoogleSheetsAuth = googleSheetsService.initAuth.bind(googleSheetsService);
export const googleSheetsSignIn = googleSheetsService.signIn.bind(googleSheetsService);
export const googleSheetsLogout = googleSheetsService.signOut.bind(googleSheetsService);
export const getGoogleSheetsAccessToken =
  googleSheetsService.getAccessToken.bind(googleSheetsService);

export async function fetchSpreadsheetMetadata(
  accessToken: string,
  spreadsheetIdOrUrl: string,
): Promise<SpreadsheetMetadata> {
  return googleSheetsService.getSpreadsheetMetadata(spreadsheetIdOrUrl, accessToken);
}

export async function createCustomerSpreadsheet(
  accessToken: string,
  title: string,
): Promise<SpreadsheetMetadata> {
  return googleSheetsService.createSpreadsheet(title, accessToken);
}

export async function writeRowsToSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
  rows: (string | number)[][],
): Promise<{ updatedRows: number }> {
  return googleSheetsService.overwriteSheetValues(spreadsheetId, sheetTitle, rows, accessToken);
}

export async function readRowsFromSheet(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
): Promise<{ headers: string[]; rows: string[][] }> {
  return googleSheetsService.readSheetTable(spreadsheetId, sheetTitle, accessToken);
}

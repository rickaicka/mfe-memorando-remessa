import { HttpClient, HttpParams } from '@angular/common/http';

import { inject, Injectable } from '@angular/core';

import { Capacitor } from '@capacitor/core';
import { Observable } from 'rxjs';

import { environment } from '../../../../environments/environment';

import {
  MemorandoArquivo,
  MemorandoNotaFiscal,
  LeituraNotaFiscal,
  MemorandoClienteLegado,
  MemorandoCreatePayload,
  MemorandoFormularioOpcoes,
  MemorandoObraLegado,
  MemorandoRemessaDetalhe,
  MemorandoRemessaFiltros,
  MemorandoRemessaListOptions,
  MemorandoRemessaResumo,
  PaginatedResponse,
} from '../models/memorando-remessa.models';

export type CampoLeituraAvancada = 'number' | 'issue_date' | 'issuer_name' | 'issuer_document' | 'total_value';
export interface LeituraAvancadaNota {
  suggestions: Partial<Record<CampoLeituraAvancada, string>>;
  warnings: string[];
}

export interface FornecedorNota {
  id: number;
  name: string;
  trade_name: string;
  document: string;
}

function resolverApiRemessas(): string {
  const configuredApi = environment.apiUrl.replace(/\/+$/, '');
  // A URL absoluta do environment tem prioridade (inclusive HML, emulator e device).
  if (/^https?:\/\//i.test(configuredApi)) return configuredApi;

  const url = globalThis.location;
  if (url && !Capacitor.isNativePlatform() &&
    ['http:', 'https:'].includes(url.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return `${url.protocol}//${url.hostname}:8000/api`;
  }
  return configuredApi;
}

@Injectable({
  providedIn: 'root',
})
export class MemorandoRemessaService {
  private readonly http = inject(HttpClient);

  private readonly apiUrl = resolverApiRemessas();

  private readonly baseUrl = `${this.apiUrl}/memorando-remessas`;

  private readonly resourceUrl = `${this.baseUrl}/memorandos`;

  listar(filtros: MemorandoRemessaFiltros): Observable<PaginatedResponse<MemorandoRemessaResumo>> {
    let params = new HttpParams()
      .set('page', filtros.page.toString())
      .set('page_size', filtros.pageSize.toString())
      .set('ordering', filtros.ordering);

    const search = filtros.search.trim();

    if (search) {
      params = params.set('search', search);
    }

    if (filtros.shippingDateFrom) {
      params = params.set('shipping_date_from', filtros.shippingDateFrom);
    }

    if (filtros.shippingDateTo) {
      params = params.set('shipping_date_to', filtros.shippingDateTo);
    }

    if (filtros.status) {
      params = params.set('status', filtros.status);
    }

    if (filtros.costCenter) {
      params = params.set('cost_center', filtros.costCenter);
    }

    return this.http.get<PaginatedResponse<MemorandoRemessaResumo>>(`${this.resourceUrl}/`, {
      params,
    });
  }

  obterOpcoesLista(): Observable<MemorandoRemessaListOptions> {
    return this.http.get<MemorandoRemessaListOptions>(`${this.baseUrl}/opcoes/`);
  }

  obterOpcoesFormulario(): Observable<MemorandoFormularioOpcoes> {
    return this.http.get<MemorandoFormularioOpcoes>(`${this.baseUrl}/opcoes/`);
  }

  listarClientesLegado(): Observable<
    MemorandoClienteLegado[] | PaginatedResponse<MemorandoClienteLegado>
  > {
    return this.http.get<MemorandoClienteLegado[] | PaginatedResponse<MemorandoClienteLegado>>(
      `${this.baseUrl}/legado/clientes/`,
    );
  }

  listarObrasLegado(
    clientName: string,
    clientDocument = '',
  ): Observable<MemorandoObraLegado[] | PaginatedResponse<MemorandoObraLegado>> {
    let params = new HttpParams().set('client_name', clientName.trim());

    const normalizedDocument = clientDocument.trim();

    if (normalizedDocument) {
      params = params.set('client_document', normalizedDocument);
    }

    return this.http.get<MemorandoObraLegado[] | PaginatedResponse<MemorandoObraLegado>>(
      `${this.baseUrl}/legado/obras/`,
      {
        params,
      },
    );
  }

  buscarObrasPorPC(
    search: string,
  ): Observable<MemorandoObraLegado[] | PaginatedResponse<MemorandoObraLegado>> {
    const params = new HttpParams().set('search', search.trim()).set('limit', '50');
    return this.http.get<MemorandoObraLegado[] | PaginatedResponse<MemorandoObraLegado>>(
      `${this.baseUrl}/legado/obras/`, { params },
    );
  }

  detalharObraLegado(legacyWorkId: number): Observable<MemorandoObraLegado> {
    return this.http.get<MemorandoObraLegado>(`${this.baseUrl}/legado/obras/${legacyWorkId}/`);
  }

  obterPorId(memorandoId: number): Observable<MemorandoRemessaDetalhe> {
    return this.http.get<MemorandoRemessaDetalhe>(`${this.resourceUrl}/${memorandoId}/`);
  }

  criar(payload: MemorandoCreatePayload): Observable<MemorandoRemessaDetalhe> {
    return this.http.post<MemorandoRemessaDetalhe>(`${this.resourceUrl}/`, payload);
  }

  atualizar(
    memorandoId: number,
    payload: Partial<MemorandoCreatePayload>,
  ): Observable<MemorandoRemessaDetalhe> {
    return this.http.patch<MemorandoRemessaDetalhe>(`${this.resourceUrl}/${memorandoId}/`, payload);
  }

  adicionarArquivo(memorandoId: number, file: File): Observable<MemorandoArquivo> {
    const formData = new FormData();

    formData.append('file', file, file.name);

    return this.http.post<MemorandoArquivo>(
      `${this.resourceUrl}/${memorandoId}/arquivos/`,
      formData,
    );
  }

  removerArquivo(memorandoId: number, arquivoId: number): Observable<void> {
    return this.http.delete<void>(`${this.resourceUrl}/${memorandoId}/arquivos/${arquivoId}/`);
  }

  removerMemorando(memorandoId: number): Observable<void> {
    return this.http.delete<void>(`${this.resourceUrl}/${memorandoId}/`);
  }

  baixarArquivo(memorandoId: number, arquivoId: number): Observable<Blob> {
    return this.http.get(`${this.resourceUrl}/${memorandoId}/arquivos/${arquivoId}/download/`, {
      responseType: 'blob',
    });
  }

  lerNota(file: File, memorandoId?: number | null): Observable<LeituraNotaFiscal> {
    const body = new FormData();
    body.append('file', file, file.name);
    if (memorandoId != null) body.append('memo_id', String(memorandoId));
    return this.http.post<LeituraNotaFiscal>(`${this.resourceUrl}/ler-nota/`, body);
  }

  lerNotaAvancada(file: File, nota: MemorandoNotaFiscal, memorandoId?: number | null): Observable<LeituraAvancadaNota> {
    const body = new FormData();
    body.append('file', file, file.name);
    body.append('mode', 'advanced');
    body.append('current', JSON.stringify({
      number: nota.number, issue_date: nota.issue_date, issuer_name: nota.issuer_name,
      issuer_document: nota.issuer_document, total_value: nota.total_value == null ? null : String(nota.total_value),
      access_key: nota.access_key, description: (nota.description ?? '').slice(0, 1000),
    }));
    if (memorandoId != null) body.append('memo_id', String(memorandoId));
    return this.http.post<LeituraAvancadaNota>(`${this.resourceUrl}/ler-nota/`, body);
  }

  salvarNotas(id: number, invoices: MemorandoNotaFiscal[], originals: (File | undefined)[] = []): Observable<MemorandoNotaFiscal[]> {
    const url = `${this.resourceUrl}/${id}/notas/`;
    if (!originals.some(Boolean)) {
      return this.http.put<MemorandoNotaFiscal[]>(url, { invoices });
    }
    const body = new FormData();
    body.append('invoices', JSON.stringify(invoices));
    originals.forEach((file, index) => {
      if (file) body.append(`invoice_file_${index}`, file, file.name);
    });
    return this.http.put<MemorandoNotaFiscal[]>(url, body);
  }

  buscarFornecedores(search: string) {
    return this.http.get<{ suppliers: FornecedorNota[] }>(
      `${this.resourceUrl}/fornecedores/`, { params: { search, detalhes: '1' } },
    );
  }

  paginaPdf(id: number, pagina: number) {
    return this.http.get<{image: string; pages: number}>(
      `${this.resourceUrl}/${id}/imprimir/`, { params: { pagina } },
    );
  }

  imprimir(id: number): Observable<Blob> {
    return this.http.get(`${this.resourceUrl}/${id}/imprimir/`, { responseType: 'blob' });
  }

  enviar(memorandoId: number): Observable<MemorandoRemessaDetalhe> {
    return this.http.post<MemorandoRemessaDetalhe>(
      `${this.resourceUrl}/${memorandoId}/enviar/`,
      {},
    );
  }
}

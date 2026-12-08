import { HttpErrorResponse } from '@angular/common/http';

import { Location } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

import {
  ChangeDetectionStrategy,
  ElementRef,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
  ViewChild,
} from '@angular/core';

import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';

import { ActivatedRoute, Router } from '@angular/router';

import {
  IonInput,
  IonSpinner,
  IonTextarea,
  IonToast,
  IonButton,
  IonActionSheet,
  IonModal,
} from '@ionic/angular/standalone';

import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';

import { HUB_USER_KEY } from '@daruix/hub-auth';

import {
  ButtonComponent,
  CardSquareComponent,
  HubIconComponent,
  SaveFooterComponent,
} from '@daruix/hub-ui';

import { addIcons } from 'ionicons';

import {
  alertCircleOutline,
  attachOutline,
  chatboxOutline,
  documentTextOutline,
  cameraOutline,
  imagesOutline,
  closeOutline,
  saveOutline,
  printOutline,
  addOutline,
  personOutline,
} from 'ionicons/icons';

import {
  catchError,
  concatMap,
  finalize,
  firstValueFrom,
  forkJoin,
  from,
  map,
  Observable,
  of,
  Subject,
  Subscription,
  switchMap,
  timer,
  tap,
  toArray,
} from 'rxjs';

import {
  MemorandoArquivo,
  MemorandoNotaFiscal,
  MemorandoCreatePayload,
  MemorandoFormularioOpcao,
  MemorandoFormularioOpcoes,
  MemorandoObraLegado,
  MemorandoRemessaDetalhe,
  MemorandoUsuarioLocal,
  PaginatedResponse,
} from '../../models/memorando-remessa.models';

import { type FornecedorNota, MemorandoRemessaService } from '../../services/memorando-remessa.service';

interface ArquivoLeitura {
  id: number;
  nome: string;
  arquivo?: File;
  estado: 'aguardando' | 'lendo' | 'falha';
  mensagem: string;
}

interface OpcaoFormulario {
  id: number;
  label: string;
}

interface ArquivoPendente {
  id: string;
  file: File;
  name: string;
  sizeLabel: string;
  localUrl: string;
}

@Component({
  selector: 'app-cadastrar-memorando-remessas',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    IonInput,
    IonSpinner,
    IonTextarea,
    IonToast,
    IonButton,
    IonActionSheet,
  IonModal,
    HubIconComponent,
    ButtonComponent,
    CardSquareComponent,
    SaveFooterComponent,
  ],
  templateUrl: './cadastrar-memorando-remessas.html',
  styleUrl: './cadastrar-memorando-remessas.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CadastrarMemorandoRemessas {
  private static readonly PURPOSES_THAT_FOCUS_NOTES = new Set<string>(['DOCUMENTOS', 'OUTROS']);

  private static readonly MAX_FILE_SIZE = 20 * 1024 * 1024;

  private readonly formBuilder = inject(FormBuilder);

  private readonly service = inject(MemorandoRemessaService);

  private readonly sanitizer = inject(DomSanitizer);

  private readonly router = inject(Router);

  private readonly activatedRoute = inject(ActivatedRoute);

  private readonly location = inject(Location);

  private readonly destroyRef = inject(DestroyRef);

  private readonly hubUserKey = inject(HUB_USER_KEY);

  @ViewChild('invoiceCamera') private invoiceCameraInput?: ElementRef<HTMLInputElement>;
  @ViewChild('invoiceGallery') private invoiceGalleryInput?: ElementRef<HTMLInputElement>;
  @ViewChild('invoiceFile') private invoiceFileInput?: ElementRef<HTMLInputElement>;

  readonly menuSalvarAberto = signal(false);
  get opcoesMenuSalvar() {
    return [
      { text: 'Salvar memorando', icon: 'save-outline', handler: () => this.salvar() },
      {
        text: 'Gerar PDF / Imprimir',
        icon: 'print-outline',
        disabled: !this.isEditing(),
        handler: () => this.imprimir(),
      },
      { text: 'Cancelar', role: 'cancel', icon: 'close-outline' },
    ];
  }

  abrirMenuSalvar(): void {
    if (this.processing() || this.loadingOptions() || this.loadingMemorando()) return;
    this.menuSalvarAberto.set(true);
  }

  readonly menuNotaAberto = signal(false);
  readonly opcoesMenuNota = [
    {
      text: 'Tirar foto',
      icon: 'camera-outline',
      handler: () => {
        void this.tirarFotoNota();
      },
    },
    {
      text: 'Escolher da galeria',
      icon: 'images-outline',
      handler: () => this.invoiceGalleryInput?.nativeElement.click(),
    },
    {
      text: 'Selecionar arquivos (XML/PDF)',
      icon: 'document-text-outline',
      handler: () => this.invoiceFileInput?.nativeElement.click(),
    },
    { text: 'Cancelar', role: 'cancel', icon: 'close-outline' },
  ];

  abrirMenuNota(): void {
    if (!this.readingNote() && !this.processing()) this.menuNotaAberto.set(true);
  }

  @ViewChild('notesTextarea')
  private notesTextarea?: IonTextarea;

  private readonly buscaPC = new Subject<string>();
  readonly pcSearch = signal('');
  readonly pcSearchError = signal<string | null>(null);
  readonly pcSearchDone = signal(false);
  readonly selectedWork = signal<MemorandoObraLegado | null>(null);

  readonly loadingOptions = signal<boolean>(true);

  readonly loadingWorks = signal<boolean>(false);

  readonly loadingMemorando = signal<boolean>(false);

  readonly processing = signal<boolean>(false);

  readonly error = signal<string | null>(null);

  readonly toastColor = signal<'success' | undefined>(undefined);
  readonly toastOpen = signal<boolean>(false);

  readonly toastMessage = signal<string>('');

  readonly isDragging = signal<boolean>(false);

  readonly purposes = signal<OpcaoFormulario[]>([]);

  readonly works = signal<MemorandoObraLegado[]>([]);

  readonly selectedPurposes = signal<ReadonlySet<number>>(new Set<number>());

  readonly selectedPurposeOptions = computed<OpcaoFormulario[]>(() => {
    const selectedIds = this.selectedPurposes();

    return this.purposes().filter((purpose) => selectedIds.has(purpose.id));
  });

  readonly selectedPurposeIds = computed<number[]>(() =>
    this.selectedPurposeOptions().map((purpose) => purpose.id),
  );

  /**
   * Arquivos selecionados no navegador,
   * mas que ainda não foram enviados.
   */
  readonly pendingAttachments = signal<ArquivoPendente[]>([]);

  /**
   * Arquivos já salvos e retornados pela API.
   */
  readonly existingAttachments = signal<MemorandoArquivo[]>([]);

  readonly notas = signal<(MemorandoNotaFiscal & { sugerirFornecedor?: boolean; ordemLeitura?: number })[]>([]);
  readonly arquivosLeitura = signal<ArquivoLeitura[]>([]);
  readonly falhasLeitura = computed(() => this.arquivosLeitura().filter(item => item.estado === 'falha'));
  private proximaLeitura = 0;
  readonly leituraStatus = signal('');
  readonly readingNote = signal(false);
  readonly memorandoId = signal<number | null>(null);

  readonly isEditing = computed<boolean>(() => this.memorandoId() !== null);

  readonly form = this.formBuilder.group({
    code: [
      {
        value: 'Gerado ao salvar',
        disabled: true,
      },
    ],

    responsible: [
      {
        value: '',
        disabled: true,
      },
    ],

    costCenter: [
      {
        value: '',
        disabled: true,
      },
      Validators.required,
    ],

    shippingDate: [this.obterDataAtual(), Validators.required],

    clientName: [{ value: '', disabled: true }],
    workName: [{ value: '', disabled: true }],

    workId: [null as number | null, Validators.required],

    notes: ['', Validators.maxLength(1000)],
    receivedByName: ['', Validators.required],
    receivedAt: [this.obterDataAtual()],
  });

  constructor() {
    addIcons({
      alertCircleOutline,
      attachOutline,
      chatboxOutline,
      documentTextOutline,
      cameraOutline,
      imagesOutline,
      closeOutline,
      saveOutline,
      printOutline,
      addOutline,
      personOutline,
    });

    this.preencherResponsavelLogado();
    this.configurarAlteracoesFormulario();

    const rotaValida = this.configurarModoFormulario();

    if (rotaValida) {
      this.carregarDadosIniciais();
    }

    this.destroyRef.onDestroy(() => {
      this.liberarPdf();
      for (const attachment of this.pendingAttachments()) {
        URL.revokeObjectURL(attachment.localUrl);
      }
    });
  }

  get notesLength(): number {
    return this.form.controls.notes.value?.length ?? 0;
  }

  voltar(): void {
    this.location.back();
  }

  salvar(): void {
    this.persistirMemorando(false);
  }

  enviar(): void {
    this.persistirMemorando(true);
  }

  private async tirarFotoNota(): Promise<void> {
    if (this.readingNote() || this.processing()) return;

    if (!Capacitor.isNativePlatform()) {
      this.invoiceCameraInput?.nativeElement.click();
      return;
    }

    this.leituraStatus.set('Abrindo a câmera…');
    this.readingNote.set(true);
    let file: File;
    try {
      const photo = await Camera.getPhoto({
        source: CameraSource.Camera,
        resultType: CameraResultType.Uri,
        quality: 90,
        saveToGallery: false,
      });
      if (!photo.webPath) throw new Error('Foto sem caminho disponível.');

      const response = await fetch(photo.webPath);
      if (!response.ok) throw new Error('Não foi possível abrir a foto.');

      const blob = await response.blob();
      file = new File([blob], `nota-fiscal.${photo.format}`, {
        type: blob.type.startsWith('image/') ? blob.type : `image/${photo.format}`,
      });
    } catch (error) {
      this.leituraStatus.set('');
      if (!this.destroyRef.destroyed && !/cancel(?:led|ed|amento)/i.test(String(error))) {
        this.exibirMensagem('Não foi possível abrir a câmera ou carregar a foto.');
      }
      return;
    } finally {
      this.readingNote.set(false);
    }

    if (!this.destroyRef.destroyed) void this.processarSelecao([file]);
  }

  capturarNota(event: Event): void {
    const target = event.target as HTMLInputElement;
    const arquivos = Array.from(target.files ?? []);
    target.value = '';
    void this.processarSelecao(arquivos);
  }

  private async processarSelecao(arquivos: File[]): Promise<void> {
    if (!arquivos.length || this.readingNote() || this.processing()) return;
    const lote = arquivos.map((arquivo): ArquivoLeitura => ({
      id: ++this.proximaLeitura, nome: arquivo.name, arquivo,
      estado: 'aguardando', mensagem: 'Aguardando',
    }));
    this.arquivosLeitura.update(anteriores => [...anteriores, ...lote]);
    await this.processarFila(lote);
  }

  substituirArquivo(id: number, campo: HTMLInputElement): void {
    const arquivo = campo.files?.[0];
    campo.value = '';
    const item = this.arquivosLeitura().find(atual => atual.id === id);
    if (!arquivo || !item || this.readingNote() || this.processing()) return;
    const novo = { ...item, nome: arquivo.name, arquivo };
    this.atualizarLeitura(id, novo);
    void this.processarFila([novo]);
  }

  repetirLeitura(id: number): void {
    const item = this.arquivosLeitura().find(atual => atual.id === id);
    if (!item?.arquivo || item.estado !== 'falha' || this.readingNote() || this.processing()) return;
    void this.processarFila([item]);
  }

  private atualizarLeitura(id: number, dados: Partial<ArquivoLeitura>): void {
    this.arquivosLeitura.update(lista => lista.map(item => item.id === id ? { ...item, ...dados } : item));
  }

  private async processarFila(lote: ArquivoLeitura[]): Promise<void> {
    this.readingNote.set(true);
    let falhas = 0;
    try {
      for (const [indice, item] of lote.entries()) {
        const arquivo = item.arquivo!;
        this.leituraStatus.set(`${indice} de ${lote.length} processado(s) · Lendo ${item.nome}…`);
        if (arquivo.size > 10 * 1024 * 1024) {
          this.atualizarLeitura(item.id, { estado: 'falha', arquivo: undefined, mensagem: 'Excede 10 MB. Selecione um arquivo menor.' });
          falhas++;
          continue;
        }
        this.atualizarLeitura(item.id, { estado: 'lendo', mensagem: 'Lendo…' });
        try {
          const resultado = await firstValueFrom(this.service.lerNota(arquivo).pipe(takeUntilDestroyed(this.destroyRef)));
          if (this.destroyRef.destroyed) return;
          const { warnings, raw_text, id, ...nota } = resultado;
          const campos = [nota.number, nota.series, nota.issue_date, nota.issuer_name,
            nota.trade_name, nota.issuer_document, nota.total_value];
          const preenchidos = campos.filter(valor => valor != null && String(valor).trim() !== '').length;
          if (!preenchidos && !nota.access_key && !nota.description) {
            this.atualizarLeitura(item.id, { estado: 'falha', mensagem: 'Nenhum campo reconhecido. Tente outra imagem ou importe o XML.' });
            falhas++;
            continue;
          }
          this.notas.update(notas => {
            const posicao = notas.findIndex(atual => (atual.ordemLeitura ?? 0) > item.id);
            const copia = notas.slice();
            copia.splice(posicao < 0 ? copia.length : posicao, 0, {
              ...nota, ordemLeitura: item.id, sugerirFornecedor: !nota.issuer_name?.trim(),
            });
            return copia;
          });
          this.arquivosLeitura.update(lista => lista.filter(atual => atual.id !== item.id));
        } catch (erro) {
          if (this.destroyRef.destroyed) return;
          this.atualizarLeitura(item.id, { estado: 'falha',
            mensagem: this.obterMensagemErro(erro as HttpErrorResponse, 'Não foi possível ler o arquivo.') });
          falhas++;
        }
      }
      const importadas = lote.length - falhas;
      if (importadas > 0) {
        this.exibirMensagem(importadas === 1 ? '1 nota importada com sucesso.' :
          `${importadas} notas importadas com sucesso.`, 'success');
      }
    } finally {
      this.leituraStatus.set('');
      this.readingNote.set(false);
    }
  }

  adicionarNota(): void {
    this.notas.update((items) => [
      ...items,
      {
        number: '',
        series: '',
        issuer_name: '',
        trade_name: '',
        issuer_document: '',
        total_value: null,
        access_key: '',
        description: '',
        source: 'MANUAL',
      },
    ]);
  }

  readonly moedaNota = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

  documentoFormatado(valor: string): string {
    const doc = (valor ?? '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
    if (/^\d{11}$/.test(doc)) return doc.replace(/^(...)(...)(...)(..)$/, '$1.$2.$3-$4');
    if (doc.length === 14) return doc.replace(/^(..)(...)(...)(....)(..)$/, '$1.$2.$3/$4-$5');
    return doc;
  }

  documentoValido(valor?: string | null): boolean {
    if (!valor?.trim()) return true;
    const doc = valor.replace(/[./\s-]/g, '').toUpperCase();
    let pesos: number[];
    if (/^\d{11}$/.test(doc)) {
      pesos = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
    } else if (/^[A-Z0-9]{12}\d{2}$/.test(doc)) {
      pesos = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    } else {
      return false;
    }
    if (/^(.)\1+$/.test(doc)) return false;
    return [1, 0].every(inicio => {
      const base = doc.slice(0, -(inicio + 1));
      const soma = Array.from(base).reduce((total, c, i) =>
        total + (c.charCodeAt(0) - 48) * pesos[inicio + i], 0);
      const resto = soma % 11;
      return Number(doc[base.length]) === (resto < 2 ? 0 : 11 - resto);
    });
  }

  editarDocumento(i: number, campo: HTMLInputElement): void {
    const valor = campo.value.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 14);
    this.alterarNota(i, 'issuer_document', valor);
    campo.value = this.documentoFormatado(valor);
  }

  editarValor(i: number, campo: HTMLInputElement): void {
    const centavos = campo.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
    const valor = centavos ? centavos.padStart(3, '0').replace(/(\d{2})$/, '.$1') : '';
    this.notas.update(notas => notas.map((nota, indice) => indice === i
      ? { ...nota, total_value: valor || null } : nota));
    campo.value = valor ? this.moedaNota.format(Number(valor)) : '';
  }

  valorFormatado(valor: string | null): string {
    return valor == null || valor === '' ? '' : this.moedaNota.format(Number(valor));
  }

  dataFormatada(valor?: string | null): string {
    return valor ? valor.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1') : 'dd/mm/aaaa';
  }

  alterarNota(index: number, field: keyof MemorandoNotaFiscal, value: string): void {
    this.notas.update((items) =>
      items.map((item, i) => (i === index ? { ...item, [field]: field === 'issue_date' && !value ? null : value } : item)),
    );
  }

  readonly fornecedores = signal<FornecedorNota[]>([]);
  readonly linhaFornecedor = signal<number | null>(null);
  readonly avisoFornecedor = signal('');
  private consultaFornecedor?: Subscription;

  fecharFornecedores(): void {
    this.consultaFornecedor?.unsubscribe();
    this.linhaFornecedor.set(null);
    this.fornecedores.set([]);
    this.avisoFornecedor.set('');
  }

  sairDoFornecedor(event: FocusEvent): void {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) {
      this.fecharFornecedores();
    }
  }

  selecionarFornecedor(index: number, fornecedor: FornecedorNota): void {
    const documento = fornecedor.document?.trim() ?? '';
    const normalizado = documento.replace(/[./\s-]/g, '');
    const cnpj = /^[A-Z0-9]{12}\d{2}$/i.test(normalizado) ? documento : '';
    this.notas.update(notas => notas.map((nota, i) => i === index ? {
      ...nota,
      issuer_name: fornecedor.name,
      trade_name: fornecedor.trade_name?.trim() || nota.trade_name,
      issuer_document: cnpj || nota.issuer_document,
    } : nota));
    this.fecharFornecedores();
  }

  buscarFornecedor(index: number, valor: string): void {
    this.fecharFornecedores();
    this.linhaFornecedor.set(index);
    this.avisoFornecedor.set('Buscando fornecedores...');
    this.consultaFornecedor = timer(250).pipe(
      switchMap(() => this.service.buscarFornecedores((valor ?? '').trim())),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: ({ suppliers }) => {
        this.fornecedores.set(suppliers);
        this.avisoFornecedor.set(suppliers.length ? '' : 'Nenhum fornecedor ativo encontrado.');
      },
      error: () => this.avisoFornecedor.set('Falha na consulta. Você pode digitar a razão social.'),
    });
  }

  removerNota(index: number): void {
    this.notas.update((items) => items.filter((_, i) => i !== index));
  }

  /** Abre um visualizador real, com download alternativo se o PDF não renderizar. */
  /** O visualizador pertence ao próprio MFE: nenhum pop-up ou aba about:blank. */
  readonly pdfMobile = Capacitor.isNativePlatform() || window.matchMedia('(max-width: 900px), (pointer: coarse)').matches;
  readonly pagina = signal(1);
  readonly paginas = signal(1);
  readonly imagemPagina = signal('');
  readonly erroPagina = signal(false);
  private geracaoPdf = 0;

  carregarPagina(numero: number): void {
    const id = this.memorandoId();
    if (id === null) return;
    const geracao = this.geracaoPdf;
    this.pagina.set(numero);
    this.imagemPagina.set('');
    this.erroPagina.set(false);
    this.service.paginaPdf(id, numero).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: resposta => {
        if (this.geracaoPdf !== geracao || this.pagina() !== numero) return;
        this.paginas.set(resposta.pages);
        this.imagemPagina.set('data:image/png;base64,' + resposta.image);
      },
      error: () => {
        if (this.geracaoPdf === geracao && this.pagina() === numero) this.erroPagina.set(true);
      },
    });
  }

  readonly pdfAberto = signal(false);
  readonly pdfCarregando = signal(false);
  readonly pdfErro = signal<string | null>(null);
  readonly pdfSeguro = signal<SafeResourceUrl | null>(null);
  readonly pdfNome = signal('memorando.pdf');
  private pdfBlob: Blob | null = null;
  private pdfUrl: string | null = null;

  imprimir(): void {
    const id = this.memorandoId();
    if (id === null) {
      this.exibirMensagem('Salve o memorando antes de imprimir.');
      return;
    }
    this.liberarPdf();
    const geracao = this.geracaoPdf;
    this.pdfNome.set(`memorando-${id}.pdf`);
    this.pdfErro.set(null);
    this.pdfAberto.set(true);
    this.pdfCarregando.set(true);
    this.service
      .imprimir(id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: async (resposta: Blob) => {
          try {
            const pdf =
              resposta instanceof Blob
                ? resposta
                : new Blob([resposta], { type: 'application/pdf' });
            if (pdf.size < 5 || (await pdf.slice(0, 5).text()) !== '%PDF-') {
              throw new Error('O servidor não retornou um PDF válido.');
            }
            if (!this.pdfAberto() || geracao !== this.geracaoPdf) return;
            this.pdfBlob = new Blob([pdf], { type: 'application/pdf' });
            this.pdfUrl = URL.createObjectURL(this.pdfBlob);
            this.pdfSeguro.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.pdfUrl));
            if (this.pdfMobile) this.carregarPagina(1);
          } catch (erro) {
            this.pdfErro.set(erro instanceof Error ? erro.message : 'Falha ao preparar o PDF.');
          } finally {
            this.pdfCarregando.set(false);
          }
        },
        error: (erro: HttpErrorResponse) => {
          this.pdfErro.set(
            this.obterMensagemErro(erro, 'Não foi possível gerar o PDF do memorando.'),
          );
          this.pdfCarregando.set(false);
        },
      });
  }

  fecharPdf(): void {
    this.pdfAberto.set(false);
    this.pdfCarregando.set(false);
    this.liberarPdf();
  }

  baixarPdf(): void {
    if (!this.pdfUrl) return;
    const link = document.createElement('a');
    link.href = this.pdfUrl;
    link.download = this.pdfNome();
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  async compartilharPdf(): Promise<void> {
    if (!this.pdfBlob) return;
    const arquivo = new File([this.pdfBlob], this.pdfNome(), { type: 'application/pdf' });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (!nav.share || (nav.canShare && !nav.canShare({ files: [arquivo] }))) {
      this.baixarPdf();
      this.exibirMensagem('Compartilhamento indisponível: use o arquivo baixado.');
      return;
    }
    try {
      await nav.share({ files: [arquivo], title: this.pdfNome() });
    } catch (erro) {
      if (erro instanceof Error && erro.name === 'AbortError') return;
      this.exibirMensagem('Não foi possível compartilhar. Use Baixar PDF.');
    }
  }

  private liberarPdf(): void {
    this.geracaoPdf++;
    this.imagemPagina.set('');
    this.paginas.set(1);
    if (this.pdfUrl) URL.revokeObjectURL(this.pdfUrl);
    this.pdfUrl = null;
    this.pdfBlob = null;
    this.pdfSeguro.set(null);
  }

  selecionarFinalidade(option: OpcaoFormulario, event: Event): void {
    const checked = this.obterChecked(event);

    this.atualizarSelecao(this.selectedPurposes, option.id, checked);

    if (checked && this.deveFocarObservacoes(option.label)) {
      this.focarObservacoes();
    }
  }

  estaFinalidadeSelecionada(id: number): boolean {
    return this.selectedPurposes().has(id);
  }

  onFileInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;

    const files = Array.from(input.files ?? []);

    this.adicionarArquivos(files);

    input.value = '';
  }

  onDragEnter(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    this.isDragging.set(true);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }

    this.isDragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    this.isDragging.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();

    this.isDragging.set(false);

    const files = Array.from(event.dataTransfer?.files ?? []);

    this.adicionarArquivos(files);
  }

  removerArquivoPendente(attachmentId: string): void {
    const attachment = this.pendingAttachments().find((item) => item.id === attachmentId);

    if (attachment) {
      URL.revokeObjectURL(attachment.localUrl);
    }

    this.pendingAttachments.update((attachments) =>
      attachments.filter((item) => item.id !== attachmentId),
    );
  }

  visualizarArquivoPendente(attachment: ArquivoPendente): void {
    window.open(attachment.localUrl, '_blank', 'noopener,noreferrer');
  }

  visualizarArquivoExistente(attachment: MemorandoArquivo): void {
    const memorandoId = this.memorandoId();

    if (memorandoId === null) {
      return;
    }

    const previewWindow = window.open('', '_blank');

    if (!previewWindow) {
      this.exibirMensagem('Permita pop-ups para visualizar o arquivo.');

      return;
    }

    previewWindow.opener = null;

    this.service
      .baixarArquivo(memorandoId, attachment.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (blob) => {
          const localUrl = URL.createObjectURL(blob);

          previewWindow.location.href = localUrl;

          window.setTimeout(
            () => {
              URL.revokeObjectURL(localUrl);
            },
            5 * 60 * 1000,
          );
        },

        error: () => {
          previewWindow.close();

          this.exibirMensagem('Não foi possível abrir o arquivo.');
        },
      });
  }

  removerArquivoExistente(attachment: MemorandoArquivo): void {
    const memorandoId = this.memorandoId();

    if (memorandoId === null) {
      return;
    }

    const confirmed = window.confirm(`Remover o arquivo "${attachment.original_name}"?`);

    if (!confirmed) {
      return;
    }

    this.processing.set(true);
    this.error.set(null);

    this.service
      .removerArquivo(memorandoId, attachment.id)
      .pipe(
        finalize(() => {
          this.processing.set(false);
        }),

        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.existingAttachments.update((attachments) =>
            attachments.filter((item) => item.id !== attachment.id),
          );

          this.exibirMensagem(`Arquivo ${attachment.original_name} removido.`);
        },

        error: (httpError: HttpErrorResponse) => {
          const message = this.obterMensagemErro(httpError, 'Não foi possível remover o arquivo.');

          this.error.set(message);
          this.exibirMensagem(message);
        },
      });
  }

  formatarTamanho(bytes: number): string {
    if (bytes < 1024) {
      return `${bytes} B`;
    }

    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  private carregarDadosIniciais(): void {
    const memorandoId = this.memorandoId();

    this.loadingOptions.set(true);

    this.loadingMemorando.set(memorandoId !== null);

    this.error.set(null);

    forkJoin({
      options: this.service.obterOpcoesFormulario(),
      memorando: memorandoId === null ? of(null) : this.service.obterPorId(memorandoId),
    })
      .pipe(
        finalize(() => {
          this.loadingOptions.set(false);
          this.loadingMemorando.set(false);
        }),

        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: ({ options, memorando }) => {
          this.preencherOpcoes(options);

          if (memorando) {
            this.preencherFormularioEdicao(memorando);
          }
        },

        error: (httpError: HttpErrorResponse) => {
          let fallback = 'Não foi possível carregar os dados do formulário.';

          if (memorandoId !== null && httpError.status === 404) {
            fallback = 'O memorando informado não foi encontrado.';

            void this.router.navigate(['lista'], {
              relativeTo: this.activatedRoute.parent,
              replaceUrl: true,
            });
          } else if (httpError.status === 403) {
            fallback = 'Você não possui permissão para acessar este memorando.';
          }

          const message = this.obterMensagemErro(httpError, fallback);

          this.error.set(message);
          this.exibirMensagem(message);
        },
      });
  }

  private configurarAlteracoesFormulario(): void {
    this.buscaPC
      .pipe(
        switchMap((query) => {
          this.pcSearchError.set(null);
          this.pcSearchDone.set(false);
          this.works.set([]);
          if (query.length < 3) {
            this.loadingWorks.set(false);
            return of([] as MemorandoObraLegado[]);
          }
          this.loadingWorks.set(true);
          return timer(300).pipe(
            switchMap(() => this.service.buscarObrasPorPC(query)),
            map((response) => this.extrairResultados(response)),
            tap(() => this.pcSearchDone.set(true)),
            catchError((httpError: HttpErrorResponse) => {
              this.pcSearchError.set(
                this.obterMensagemErro(
                  httpError,
                  'Não foi possível buscar o PC. Digite novamente para tentar de novo.',
                ),
              );
              return of([] as MemorandoObraLegado[]);
            }),
            finalize(() => this.loadingWorks.set(false)),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((works) => this.works.set(works));
  }

  onPCSearch(event: Event): void {
    const value = (event as CustomEvent<{ value?: string | null }>).detail?.value ?? '';
    this.fecharFornecedores();
    this.pcSearch.set(value);
    this.selectedWork.set(null);
    this.form.patchValue({ workId: null, costCenter: '', clientName: '', workName: '' });
    this.form.controls.workId.markAsDirty();
    this.buscaPC.next(value.trim());
  }

  selecionarPC(work: MemorandoObraLegado): void {
    // Cancela uma consulta pendente antes de guardar a seleção.
    this.buscaPC.next('');
    this.selectedWork.set(work);
    this.pcSearch.set(work.cost_center);
    this.form.patchValue({
      workId: work.legacy_work_id,
      costCenter: work.cost_center,
      clientName: work.client_name,
      workName: work.work_name,
    });
    this.form.controls.workId.markAsDirty();
  }

  private preencherResponsavelLogado(): void {
    const rawUser = localStorage.getItem(this.hubUserKey);

    if (!rawUser) {
      this.form.controls.responsible.setValue('');

      return;
    }

    try {
      const user = JSON.parse(rawUser) as MemorandoUsuarioLocal;

      const userName = user.name || user.nome || user.username || '';

      this.form.controls.responsible.setValue(userName);
      // No cadastro, sugerir o usuário autenticado como recebedor.
      // O campo continua editável para informar outra pessoa, se necessário.
      if (!this.form.controls.receivedByName.value?.trim()) {
        this.form.controls.receivedByName.setValue(userName);
      }
    } catch {
      this.form.controls.responsible.setValue('');
    }
  }

  private preencherOpcoes(response: MemorandoFormularioOpcoes): void {
    this.purposes.set(this.normalizarOpcoes(response.purposes ?? response.finalidades ?? []));
  }

  private persistirMemorando(shouldSend: boolean): void {
    if (this.readingNote()) return;
    if (!this.validarFormulario()) {
      return;
    }

    let payload: MemorandoCreatePayload;

    try {
      payload = this.criarPayload();
    } catch {
      //this.exibirMensagem('Busque o PC e selecione a obra correspondente.');

      return;
    }

    const existingId = this.memorandoId();

    const request$ =
      existingId === null
        ? this.service.criar(payload)
        : this.service.atualizar(existingId, payload);

    this.processing.set(true);
    this.error.set(null);

    request$
      .pipe(
        map((memorando) => memorando),
        concatMap((memorando) =>
          this.service.salvarNotas(memorando.id, this.notas().map(({ sugerirFornecedor, ordemLeitura, ...nota }) => nota)).pipe(map(() => memorando)),
        ),

        concatMap((memorando) => {
          if (!shouldSend) {
            return of(memorando);
          }

          return this.service.enviar(memorando.id);
        }),

        finalize(() => {
          this.processing.set(false);
        }),

        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (memorando) => {
          const wasCreated = existingId === null;

          this.memorandoId.set(memorando.id);

          this.form.controls.code.setValue(memorando.code);

          this.existingAttachments.set(memorando.attachments ?? []);
          if ((memorando.invoices ?? []).length > 0) this.notas.set(memorando.invoices);

          this.selectedPurposes.set(
            new Set(
              (memorando.selected_options ?? [])
                .filter((option) => option.option_type === 'FINALIDADE')
                .map((option) => option.id),
            ),
          );

          this.form.markAsPristine();
          this.form.markAsUntouched();

          let message: string;

          if (shouldSend) {
            message = `Memorando ${memorando.code} enviado com sucesso.`;
          } else if (wasCreated) {
            message = `Memorando ${memorando.code} salvo com sucesso.`;
          } else {
            message = `Memorando ${memorando.code} atualizado com sucesso.`;
          }

          this.exibirMensagem(message);

          if (wasCreated) {
            void this.router.navigate(['editar-memorando', memorando.id], {
              relativeTo: this.activatedRoute.parent,

              replaceUrl: true,
            });
          }
        },

        error: (httpError: HttpErrorResponse) => {
          let fallback: string;

          if (shouldSend) {
            fallback = 'Não foi possível enviar o memorando.';
          } else if (existingId === null) {
            fallback = 'Não foi possível salvar o memorando.';
          } else {
            fallback = 'Não foi possível atualizar o memorando.';
          }

          if (httpError.status === 404) {
            fallback = 'O memorando não existe mais ou foi removido.';
          } else if (httpError.status === 403) {
            fallback = 'Você não possui permissão para alterar este memorando.';
          }

          const message = this.obterMensagemErro(httpError, fallback);

          this.error.set(message);
          this.exibirMensagem(message);
        },
      });
  }

  private enviarArquivosPendentes(
    memorando: MemorandoRemessaDetalhe,
  ): Observable<MemorandoRemessaDetalhe> {
    const attachments = [...this.pendingAttachments()];

    if (attachments.length === 0) {
      return of(memorando);
    }

    return from(attachments).pipe(
      concatMap((attachment) =>
        this.service.adicionarArquivo(memorando.id, attachment.file).pipe(
          tap((uploadedAttachment) => {
            URL.revokeObjectURL(attachment.localUrl);

            this.pendingAttachments.update((currentAttachments) =>
              currentAttachments.filter((item) => item.id !== attachment.id),
            );

            this.existingAttachments.update((currentAttachments) => [
              uploadedAttachment,

              ...currentAttachments.filter((item) => item.id !== uploadedAttachment.id),
            ]);
          }),
        ),
      ),

      toArray(),

      concatMap(() => this.service.obterPorId(memorando.id)),
    );
  }

  private criarPayload(): MemorandoCreatePayload {
    const raw = this.form.getRawValue();

    const work = this.selectedWork();
    if (!work || raw.workId !== work.legacy_work_id) {
      throw new Error('Selecione um PC válido.');
    }

    return {
      legacy_work_id: work.legacy_work_id,

      shipping_date: raw.shippingDate ?? '',

      subject: '',

      attention_to: '',

      notes: raw.notes?.trim() ?? '',

      option_ids: [...this.selectedPurposes()],
      received_by_name: raw.receivedByName?.trim() ?? '',
      received_at: raw.receivedAt || null,
    };
  }

  private validarFormulario(): boolean {
    const invalida = this.notas().findIndex(nota => !this.documentoValido(nota.issuer_document));
    if (invalida >= 0) {
      this.exibirMensagem(`Revise o CPF/CNPJ do emitente da nota ${invalida + 1}.`);
      return false;
    }
    if (this.notas().length === 0 || this.notas().some((note) => !note.number.trim())) {
      this.exibirMensagem('Adicione pelo menos uma NF com número válido.');
      return false;
    }
    if (this.form.valid) {
      return true;
    }

    this.form.markAllAsTouched();

    this.exibirMensagem('Preencha os campos obrigatórios.');

    return false;
  }

  private adicionarArquivos(files: File[]): void {
    if (files.length === 0) {
      return;
    }

    const currentAttachments = this.pendingAttachments();

    const validFiles = files.filter((file) => {
      if (file.size > CadastrarMemorandoRemessas.MAX_FILE_SIZE) {
        this.exibirMensagem(`O arquivo ${file.name} ultrapassa 20 MB.`);

        return false;
      }

      const alreadyExists = currentAttachments.some(
        (attachment) =>
          attachment.file.name === file.name &&
          attachment.file.size === file.size &&
          attachment.file.lastModified === file.lastModified,
      );

      if (alreadyExists) {
        this.exibirMensagem(`O arquivo ${file.name} já foi adicionado.`);

        return false;
      }

      return true;
    });

    const newAttachments = validFiles.map((file, index): ArquivoPendente => ({
      id: this.gerarId(index),
      file,
      name: file.name,

      sizeLabel: this.formatarTamanho(file.size),

      localUrl: URL.createObjectURL(file),
    }));

    this.pendingAttachments.update((attachments) => [...attachments, ...newAttachments]);
  }

  private atualizarSelecao(
    selectionSignal: {
      (): ReadonlySet<number>;

      update(updater: (value: ReadonlySet<number>) => ReadonlySet<number>): void;
    },

    id: number,
    checked: boolean,
  ): void {
    selectionSignal.update((current) => {
      const updated = new Set(current);

      if (checked) {
        updated.add(id);
      } else {
        updated.delete(id);
      }

      return updated;
    });
  }

  private deveFocarObservacoes(label: string): boolean {
    const normalizedLabel = this.normalizarTexto(label);

    return CadastrarMemorandoRemessas.PURPOSES_THAT_FOCUS_NOTES.has(normalizedLabel);
  }

  private focarObservacoes(): void {
    window.setTimeout(() => {
      const textarea = this.notesTextarea;

      if (!textarea) {
        return;
      }

      void textarea.getInputElement().then((input) => {
        input.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });

        return textarea.setFocus();
      });
    });
  }

  private obterChecked(event: Event): boolean {
    const customEvent = event as CustomEvent<{
      checked?: boolean;
    }>;

    return Boolean(customEvent.detail?.checked);
  }

  private normalizarOpcoes(options: MemorandoFormularioOpcao[]): OpcaoFormulario[] {
    return options.map((option) => ({
      id: option.id,

      label: option.name || option.nome || option.label || option.code || `Opção ${option.id}`,
    }));
  }

  private extrairResultados<T>(response: T[] | PaginatedResponse<T>): T[] {
    if (Array.isArray(response)) {
      return response;
    }

    return response.results ?? [];
  }

  private normalizarTexto(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
  }

  private obterDataAtual(): string {
    const date = new Date();

    const year = date.getFullYear();

    const month = String(date.getMonth() + 1).padStart(2, '0');

    const day = String(date.getDate()).padStart(2, '0');

    return `${year}-${month}-${day}`;
  }

  private gerarId(index: number): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }

    return `${Date.now()}-${index}`;
  }

  private exibirMensagem(message: string, color?: 'success'): void {
    this.toastColor.set(color);
    this.toastMessage.set(message);
    this.toastOpen.set(false);

    window.setTimeout(() => {
      this.toastOpen.set(true);
    });
  }

  private configurarModoFormulario(): boolean {
    const idParam = this.activatedRoute.snapshot.paramMap.get('id');

    if (idParam === null) {
      this.memorandoId.set(null);

      return true;
    }

    const id = Number(idParam);

    if (!Number.isInteger(id) || id <= 0) {
      this.error.set('O identificador do memorando é inválido.');

      this.exibirMensagem('O identificador do memorando é inválido.');

      void this.router.navigate(['lista'], {
        relativeTo: this.activatedRoute.parent,

        replaceUrl: true,
      });

      return false;
    }

    this.memorandoId.set(id);

    return true;
  }

  private preencherFormularioEdicao(memorando: MemorandoRemessaDetalhe): void {
    const primaryResponsible =
      memorando.responsible_users.find((responsible) => responsible.is_primary) ??
      memorando.responsible_users[0];

    this.form.patchValue(
      {
        code: memorando.code,

        responsible: primaryResponsible?.name || primaryResponsible?.username || '',

        costCenter: memorando.cost_center,

        shippingDate: memorando.shipping_date,

        notes: memorando.notes ?? '',
        receivedByName:
          memorando.received_by_name?.trim() || this.form.controls.receivedByName.value || '',
        receivedAt: memorando.received_at ?? '',
      },
      {
        emitEvent: false,
      },
    );

    const purposeIds = (memorando.selected_options ?? [])
      .filter((option) => option.option_type === 'FINALIDADE')
      .map((option) => option.id);

    this.selectedPurposes.set(new Set(purposeIds));

    this.existingAttachments.set(memorando.attachments ?? []);
    this.notas.set(memorando.invoices ?? []);

    if (memorando.legacy_work_id !== null) {
      // Preserva o vínculo e os dados já salvos, sem depender da busca de clientes.
      const work: MemorandoObraLegado = {
        legacy_work_id: memorando.legacy_work_id,
        legacy_proposal_id: memorando.legacy_proposal_id,
        cost_center: memorando.cost_center,
        work_name: memorando.work_name,
        client_name: memorando.client_name,
        client_document: memorando.client_document,
      };
      this.selectedWork.set(work);
      this.pcSearch.set(work.cost_center);
      this.form.patchValue(
        {
          workId: work.legacy_work_id,
          clientName: work.client_name,
          workName: work.work_name,
        },
        { emitEvent: false },
      );
    }
    this.form.markAsPristine();
    this.form.markAsUntouched();
  }

  private obterMensagemErro(httpError: HttpErrorResponse, fallback: string): string {
    const response = httpError.error;

    if (typeof response === 'string' && response.trim()) {
      return response;
    }

    if (!response || typeof response !== 'object') {
      return fallback;
    }

    const errorObject = response as Record<string, unknown>;

    const detail = errorObject['detail'];

    if (typeof detail === 'string' && detail.trim()) {
      return detail;
    }

    const sendError = errorObject['send_error'];

    if (typeof sendError === 'string' && sendError.trim()) {
      return sendError;
    }

    for (const value of Object.values(errorObject)) {
      if (typeof value === 'string' && value.trim()) {
        return value;
      }

      if (Array.isArray(value) && typeof value[0] === 'string') {
        return value[0];
      }
    }

    return fallback;
  }
}

import { invoiceDocument, formatInvoiceDocument, formatInvoiceAmount, invoiceAmountFromInput } from './invoice-masks';
import { HubPageBackComponent } from '../../../../shared/page-header/page-header-slots';
import { HttpErrorResponse } from '@angular/common/http';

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
import { Capacitor, registerPlugin } from '@capacitor/core';

const DaruixPdf = registerPlugin<{
  share(options: { filename: string; base64: string }): Promise<void>;
  print(options: { filename: string; base64: string }): Promise<void>;
}>('DaruixPdf');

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

import { type CampoLeituraAvancada, type LeituraAvancadaNota, type FornecedorNota, MemorandoRemessaService } from '../../services/memorando-remessa.service';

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
  imports: [HubPageBackComponent, 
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
      text: 'Selecionar arquivo (XML/PDF)',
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

  readonly notas = signal<(MemorandoNotaFiscal & { sugerirFornecedor?: boolean; arquivoOriginal?: File; avisosLeitura?: string[] })[]>([]);
  // Apenas o mobile usa a sanfona; o desktop mantém todos os cartões abertos.
  readonly notaExpandida = signal<number | null>(null);

  alternarNota(index: number): void {
    this.fecharFornecedores();
    this.notaExpandida.update(atual => atual === index ? null : index);
  }

  tipoArquivoNota(nota: MemorandoNotaFiscal & { arquivoOriginal?: File }): string {
    const nome = nota.arquivoOriginal?.name || nota.original_file_name || '';
    const extensao = /\.([a-z0-9]+)$/i.exec(nome.trim())?.[1].toUpperCase();
    if (extensao === 'JPEG' || extensao === 'JPG') return 'JPG';
    if (extensao && ['PDF', 'XML', 'PNG', 'WEBP'].includes(extensao)) return extensao;

    // Para uploads sem extensão reconhecida, usa o MIME informado pelo navegador.
    const mime = nota.arquivoOriginal?.type.toLowerCase().split(';')[0].trim();
    switch (mime) {
      case 'application/pdf': return 'PDF';
      case 'application/xml':
      case 'text/xml': return 'XML';
      case 'image/jpeg': return 'JPG';
      case 'image/png': return 'PNG';
      case 'image/webp': return 'WEBP';
    }
    if (nome || nota.arquivoOriginal) return 'Arquivo';
    return nota.source === 'MANUAL' ? 'Manual' : '';
  }

  private abrirUltimaNota(): void {
    this.fecharFornecedores();
    this.notaExpandida.set(this.notas().length - 1);
  }

  readonly alertaNota = signal('');
  readonly leituraStatus = signal('');
  readonly readingNote = signal(false);
  readonly memorandoId = signal<number | null>(null);
  readonly revisao = signal(0);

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
    if (this.processing() || this.readingNote()) return;
    if ((this.form.dirty || this.pendingAttachments().length > 0 || this.notas().some(nota => !!nota.arquivoOriginal)) &&
        !window.confirm('Sair do memorando? Alterações não salvas serão descartadas.')) return;
    void this.router.navigate(['lista'], { relativeTo: this.activatedRoute.parent });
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

    if (!this.destroyRef.destroyed) this.lerArquivoNota(file);
  }

  capturarNota(event: Event): void {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (file) this.lerArquivoNota(file);
  }

  private lerArquivoNota(file: File): void {
    if (this.readingNote() || this.processing()) return;
    this.alertaNota.set('');
    if (file.size > 10 * 1024 * 1024) {
      this.leituraStatus.set('O arquivo excede o limite de 10 MB. Selecione outro arquivo.');
      return;
    }
    this.leituraStatus.set(`Lendo ${file.name}…`);
    this.readingNote.set(true);
    this.service
      .lerNota(file, this.memorandoId())
      .pipe(
        finalize(() => this.readingNote.set(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          const { warnings, raw_text, id, ...note } = result;
          const campos = [note.number, note.issue_date, note.issuer_name, note.issuer_document, note.total_value];
          const encontrados = campos.filter(valor => valor != null && String(valor).trim() !== '').length;
          if (!encontrados && !note.series && !note.trade_name && !note.access_key && !note.description && !/\.(?:jpe?g|png|webp)$/i.test(file.name)) {
            this.leituraStatus.set(`Nenhum campo reconhecido em ${file.name}. Tente outra imagem, importe o XML ou adicione a nota manualmente.`);
            return;
          }
          const existente = this.notas().findIndex(item => this.mesmaNota(item, note));
          if (existente >= 0) {
            const anterior = this.notas()[existente];
            this.leituraStatus.set('');
            this.alertaNota.set(`O documento nº ${anterior.number} já está na posição ${existente + 1} deste memorando, para o mesmo fornecedor. Para substituir a foto, remova a nota existente e importe novamente.`);
            // O aviso inline possui role="alert" e fica ao lado do upload.
            // Não duplicar a mensagem em um toast que cobre o cabeçalho mobile.
            return;
          }
          this.leituraStatus.set(`${file.name} · ${encontrados} de 5 dados principais preenchidos. Confira a nota abaixo.`);
          this.notas.update((items) => [...items, { ...note, arquivoOriginal: file, avisosLeitura: warnings ?? [], sugerirFornecedor: !note.issuer_name?.trim() }]);
          this.abrirUltimaNota();
          // Avisos de leitura ficam no cartão; não cobrir o cabeçalho com toast.
        },
        error: (err: HttpErrorResponse) => {
          const message = this.obterMensagemErro(err, 'Não foi possível ler a nota. Tente novamente.');
          this.leituraStatus.set('');
          this.alertaNota.set(message);
          this.exibirMensagem(message);
        },
      });
  }

  adicionarNota(): void {
    if (this.processing()) return;
    this.alertaNota.set('');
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
    this.abrirUltimaNota();
  }

  readonly formatInvoiceDocument = formatInvoiceDocument;
  readonly formatInvoiceAmount = formatInvoiceAmount;

  alterarDocumentoNota(index: number, event: Event): void {
    if (this.processing()) return;
    const input = event.target as HTMLInputElement;
    const value = invoiceDocument(input.value).replace(/[^A-Z0-9]/g, '').slice(0, 14);
    input.value = formatInvoiceDocument(value);
    this.alterarNota(index, 'issuer_document', value);
  }

  alterarValorNota(index: number, event: Event): void {
    if (this.processing()) return;
    const input = event.target as HTMLInputElement;
    const value = invoiceAmountFromInput(input.value);
    input.value = formatInvoiceAmount(value);
    this.alterarNota(index, 'total_value', value ?? '');
  }

  alterarNota(index: number, field: keyof MemorandoNotaFiscal, value: string): void {
    if (this.processing()) return;
    this.alertaNota.set('');
    this.notas.update((items) =>
      items.map((item, i) => (i === index ? { ...item, [field]: (field === 'issue_date' || field === 'total_value') && !value ? null : value } : item)),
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
    if (this.processing()) return;
    this.alertaNota.set('');
    const documento = fornecedor.document?.trim() ?? '';
    const normalizado = documento.replace(/[./\s-]/g, '');
    const docFornecedor = /^(?:[A-Z0-9]{12}\d{2}|\d{11})$/i.test(normalizado) ? normalizado.toUpperCase() : '';
    this.notas.update(notas => notas.map((nota, i) => i === index ? {
      ...nota,
      issuer_name: fornecedor.name,
      trade_name: fornecedor.trade_name?.trim() || nota.trade_name,
      issuer_document: docFornecedor || (this.normalizarTexto(nota.issuer_name) === this.normalizarTexto(fornecedor.name) ? nota.issuer_document : ''),
    } : nota));
    this.fecharFornecedores();
  }

  buscarFornecedor(index: number, valor: string): void {
    const termo = (valor ?? '').trim();
    this.fecharFornecedores();
    if (termo.length < 3) return;
    this.linhaFornecedor.set(index);
    this.avisoFornecedor.set('Buscando fornecedores...');
    this.consultaFornecedor = timer(250).pipe(
      switchMap(() => this.service.buscarFornecedores(termo)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: ({ suppliers }) => {
        this.fornecedores.set(suppliers);
        this.avisoFornecedor.set(suppliers.length ? '' : 'Nenhum fornecedor ativo encontrado.');
      },
      error: () => this.avisoFornecedor.set('Falha na consulta. Você pode digitar a razão social.'),
    });
  }

  // A proposta é ligada ao objeto da nota, não ao índice da sanfona.
  readonly leituraAvancadaEm = signal<number | null>(null);
  readonly propostaAvancada = signal<{ nota: MemorandoNotaFiscal; resposta: LeituraAvancadaNota } | null>(null);
  private readonly camposAvancados: ReadonlyArray<{ campo: CampoLeituraAvancada; label: string }> = [
    { campo: 'number', label: 'Número' }, { campo: 'issue_date', label: 'Emissão' },
    { campo: 'issuer_name', label: 'Razão social' }, { campo: 'issuer_document', label: 'CPF/CNPJ' },
    { campo: 'total_value', label: 'Valor total' },
  ];

  podeLerAvancado(nota: MemorandoNotaFiscal & { arquivoOriginal?: File }): boolean {
    const file = nota.arquivoOriginal;
    return !!file && /\.(?:jpe?g|png|webp)$/i.test(file.name) && !!this.pendenciasNota(nota);
  }

  sugestoesAvancadas(nota: MemorandoNotaFiscal): Array<{ campo: CampoLeituraAvancada; label: string; valor: string }> {
    const proposta = this.propostaAvancada();
    if (!proposta || proposta.nota !== nota) return [];
    return this.camposAvancados.flatMap(({ campo, label }) => {
      const valor = proposta.resposta.suggestions?.[campo];
      return typeof valor === 'string' && valor.trim() && !String(nota[campo] ?? '').trim()
        ? [{ campo, label, valor }] : [];
    });
  }

  formatarSugestaoAvancada(campo: CampoLeituraAvancada, valor: string): string {
    if (campo === 'issuer_document') return formatInvoiceDocument(valor);
    if (campo === 'total_value') return 'R$ ' + formatInvoiceAmount(valor);
    if (campo === 'issue_date') return valor.split('-').reverse().join('/');
    return valor;
  }

  lerNotaAvancada(index: number): void {
    const nota = this.notas()[index];
    if (!nota || !nota.arquivoOriginal || !this.podeLerAvancado(nota) || this.processing() || this.readingNote()) return;
    this.fecharFornecedores();
    this.alertaNota.set('');
    this.propostaAvancada.set(null);
    this.leituraAvancadaEm.set(index);
    this.processing.set(true);
    this.leituraStatus.set('Leitura visual avançada em andamento. Pode levar mais de um minuto.');
    this.service.lerNotaAvancada(nota.arquivoOriginal, nota, this.memorandoId()).pipe(
      finalize(() => { this.leituraAvancadaEm.set(null); this.processing.set(false); }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: resposta => {
        if (this.notas()[index] !== nota) {
          this.leituraStatus.set('A nota mudou durante a leitura. Nenhuma sugestão aplicada.');
          return;
        }
        this.propostaAvancada.set({ nota, resposta });
        const count = this.sugestoesAvancadas(nota).length;
        this.leituraStatus.set(count ? 'Confira as sugestões da IA no cartão da nota antes de aplicar.' : 'A leitura avançada não recuperou outros campos.');
      },
      error: (err: HttpErrorResponse) => {
        this.leituraStatus.set(this.obterMensagemErro(err, 'Leitura avançada indisponível. Os dados atuais foram preservados.'));
      },
    });
  }

  aplicarLeituraAvancada(index: number): void {
    if (this.processing() || this.readingNote()) return;
    const nota = this.notas()[index];
    const proposta = this.propostaAvancada();
    if (!nota || !proposta || proposta.nota !== nota) return;
    const sugestoes = this.sugestoesAvancadas(nota);
    if (!sugestoes.length) return;
    const updated = { ...nota };
    for (const { campo, valor } of sugestoes) Object.assign(updated, { [campo]: valor });
    if (this.notas().some((other, i) => i !== index && this.mesmaNota(other, updated))) {
      this.alertaNota.set('As sugestões identificam uma nota já vinculada. Nenhum campo alterado.');
      return;
    }
    updated.avisosLeitura = [...new Set([...(nota.avisosLeitura ?? []), ...(proposta.resposta.warnings ?? []), 'Campos sugeridos pela IA visual e aceitos pelo usuário; confira antes de salvar.'])];
    updated.sugerirFornecedor = !updated.issuer_name?.trim();
    this.notas.update(items => items.map((item, i) => i === index ? updated : item));
    this.propostaAvancada.set(null);
    this.leituraStatus.set(`${sugestoes.length} campo(s) preenchido(s) após conferência. Os dados anteriores foram mantidos.`);
  }

  pendenciasNota(nota: MemorandoNotaFiscal): string {
    const pendencias = [!nota.number?.trim() && 'número', !nota.issue_date && 'emissão', !nota.issuer_name?.trim() && 'razão social', !nota.issuer_document?.trim() && 'CPF/CNPJ', (nota.total_value == null || String(nota.total_value).trim() === '') && 'valor'];
    return pendencias.filter(Boolean).join(', ');
  }

  avisosNota(nota: { avisosLeitura?: string[]; number?: string; issuer_name?: string; issuer_document?: string; issue_date?: string | null; total_value?: string | null }): string[] {
    const avisos = (nota.avisosLeitura ?? []).filter(aviso => {
      const texto = aviso.toLocaleLowerCase('pt-BR');
      if (!texto.startsWith('não foi possível identificar') && !texto.startsWith('não foi possível reconhecer')) return true;
      if (/cpf|cnpj/.test(texto)) return !nota.issuer_document;
      if (/locador|razão social|nome do prestador/.test(texto)) return !nota.issuer_name;
      if (/data de emissão/.test(texto)) return !nota.issue_date;
      if (/número/.test(texto)) return !nota.number;
      if (/valor/.test(texto)) return nota.total_value == null || nota.total_value === '';
      return true;
    });
    return [...new Set(avisos)];
  }

  removerNota(index: number): void {
    if (this.processing()) return;
    this.fecharFornecedores();
    this.alertaNota.set('');
    const aberta = this.notaExpandida();
    this.notas.update((items) => items.filter((_, i) => i !== index));
    const total = this.notas().length;
    if (!total) this.notaExpandida.set(null);
    else if (aberta === index) this.notaExpandida.set(Math.min(index, total - 1));
    else if (aberta !== null && aberta > index) this.notaExpandida.set(aberta - 1);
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
    const code = this.form.controls.code.value || `memorando-${id}`;
    const revision = this.revisao();
    this.pdfNome.set(`${code}${revision > 0 ? `-R${String(revision).padStart(2, '0')}` : ''}.pdf`);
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

  readonly pdfAndroid = Capacitor.getPlatform() === 'android' && Capacitor.isNativePlatform();
  readonly pdfAcaoNativa = signal(false);

  private async executarPdfNativo(acao: 'share' | 'print'): Promise<void> {
    const blob = this.pdfBlob;
    if (!blob || this.pdfAcaoNativa()) return;
    if (!Capacitor.isPluginAvailable('DaruixPdf')) {
      this.exibirMensagem('Atualize o APK para habilitar a impressão e o compartilhamento nativos.');
      return;
    }
    if (blob.size > 20 * 1024 * 1024) {
      this.exibirMensagem('O PDF ultrapassa o limite de 20 MB. Use Baixar PDF.');
      return;
    }
    const filename = this.pdfNome();
    this.pdfAcaoNativa.set(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onabort = () => reject(new Error('Leitura cancelada.'));
        reader.onload = () => {
          const data = reader.result;
          if (typeof data !== 'string' || !data.includes(',')) {
            reject(new Error('PDF inválido.')); return;
          }
          resolve(data.slice(data.indexOf(',') + 1));
        };
        reader.readAsDataURL(blob);
      });
      await DaruixPdf[acao]({ filename, base64 });
    } catch (erro) {
      this.exibirMensagem(erro instanceof Error ? erro.message :
        (acao === 'print' ? 'Não foi possível abrir a impressão.' : 'Não foi possível compartilhar o PDF.'));
    } finally {
      this.pdfAcaoNativa.set(false);
    }
  }

  async imprimirPdfNativo(): Promise<void> {
    await this.executarPdfNativo('print');
  }

  async compartilharPdf(): Promise<void> {
    if (!this.pdfBlob) return;
    if (this.pdfAndroid) {
      await this.executarPdfNativo('share');
      return;
    }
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
    if (this.readingNote() || this.processing()) return;
    this.alertaNota.set('');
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
        tap(memorando => {
          // Se a gravação das notas falhar, a próxima tentativa reaproveita o rascunho.
          this.memorandoId.set(memorando.id);
          this.revisao.set(memorando.revision ?? 0);
          this.form.controls.code.setValue(memorando.code);
        }),
        concatMap(memorando => {
          const notas = this.notas();
          return this.service.salvarNotas(
            memorando.id,
            notas.map(({ sugerirFornecedor, arquivoOriginal, original_file_name, avisosLeitura, ...nota }) => ({ ...nota, issuer_document: invoiceDocument(nota.issuer_document) })),
            notas.map(nota => nota.arquivoOriginal),
          ).pipe(
            tap(saved => this.notas.set(saved)),
            concatMap(() => this.service.obterPorId(memorando.id)),
          );
        }),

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
          this.revisao.set(memorando.revision ?? 0);

          this.form.controls.code.setValue(memorando.code);

          this.existingAttachments.set(memorando.attachments ?? []);
          this.notas.set(memorando.invoices ?? []);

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

          if (this.activatedRoute.snapshot.paramMap.get('id') === null) {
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
          if (httpError.error?.code === 'duplicate_invoice' || httpError.error?.code?.[0] === 'duplicate_invoice') {
            this.alertaNota.set(message);
          }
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

  private mesmaNota(a: MemorandoNotaFiscal, b: MemorandoNotaFiscal): boolean {
    const numero = (v: string) => {
      const n = (v ?? '').replace(/[.\s-]/g, '').toUpperCase();
      return /^\d+$/.test(n) ? n.replace(/^0+(?=\d)/, '') : n;
    };
    const documento = (v: string) => {
      const doc = (v ?? '').replace(/[./\s-]/g, '').toUpperCase();
      if (!doc || new Set(doc).size === 1) return '';
      const pesos = /^\d{11}$/.test(doc)
        ? [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]
        : /^[A-Z0-9]{12}\d{2}$/.test(doc)
          ? [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [];
      if (!pesos.length) return '';
      const digito = (base: string, weights: number[]) => {
        const resto = [...base].reduce((sum, c, i) => sum + (c.charCodeAt(0) - 48) * weights[i], 0) % 11;
        return resto < 2 ? 0 : 11 - resto;
      };
      return digito(doc.slice(0, -2), pesos.slice(1)) === Number(doc.slice(-2, -1)) &&
        digito(doc.slice(0, -1), pesos) === Number(doc.slice(-1)) ? doc : '';
    };
    const nome = (v: string) => this.normalizarTexto(v ?? '').replace(/[^\p{L}\p{N}]/gu, '');
    if (!numero(a.number) || numero(a.number) !== numero(b.number)) return false;
    const da = documento(a.issuer_document), db = documento(b.issuer_document);
    return da && db ? da === db : !!nome(a.issuer_name) && nome(a.issuer_name) === nome(b.issuer_name);
  }

  private validarFormulario(): boolean {
    const semNumero = this.notas().findIndex(note => !note.number.trim());
    if (this.notas().length === 0 || semNumero >= 0) {
      if (semNumero >= 0) this.notaExpandida.set(semNumero);
      this.exibirMensagem('Adicione pelo menos uma NF com número válido.');
      return false;
    }
    const notas = this.notas();
    const semFornecedor = notas.findIndex(nota => !nota.issuer_name?.trim() && !nota.issuer_document?.trim());
    if (semFornecedor >= 0) {
      this.notaExpandida.set(semFornecedor);
      this.alertaNota.set('Informe a razão social ou CPF/CNPJ do fornecedor de todas as notas.');
      this.exibirMensagem(this.alertaNota());
      return false;
    }
    const duplicada = notas.findIndex((nota, i) => notas.slice(0, i).some(other => this.mesmaNota(nota, other)));
    if (duplicada >= 0) {
      this.notaExpandida.set(duplicada);
      this.alertaNota.set('Não é possível fazer esse upload. Número da nota e fornecedor já utilizados neste memorando.');
      this.exibirMensagem(this.alertaNota());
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

  private exibirMensagem(message: string): void {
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
    this.revisao.set(memorando.revision ?? 0);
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
    this.notaExpandida.set(this.notas().length ? 0 : null);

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

    const sendError = errorObject['send_error'];
    if (typeof sendError === 'string' && sendError.trim()) {
      return sendError;
    }
    const detail = errorObject['detail'];
    if (typeof detail === 'string' && detail.trim()) {
      return detail;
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

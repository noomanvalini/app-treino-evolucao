# ClipzBody — Design System Oficial (`DESIGN.md`)

> **Propósito deste documento**: Referência oficial do Design System do **ClipzBody** para manter consistência visual entre código, Figma e Google Stitch.

---

## 1. Visão do Produto & Direção Estética

- **Nome do App**: ClipzBody
- **Categoria**: Fitness Tracker / Acompanhamento de Hipertrofia, Força (1RM), Medidas Corporais, Histórico e Coach IA (PWA Mobile-First).
- **Idioma da Interface**: Português (`pt-BR`).
- **Personalidade Visual**:
  - **Carbon Dark Contrast**: Fundo global preto carvão (`#100F0F`) com cards escuros elevados (`#151413`) contornados por borda sutil (`border-white/[0.08]`), combinados estrategicamente com cards/modais de destaque em **Off-White (`#F4F4F0`)** para quebrar monotonia e destacar ações principais.
  - **Acento Âmbar + Semântica Limão**: Âmbar (`#F59E0B` / `#FFB95F`) como cor primária de marca e interação; Verde-Limão (`#D3E156`) reservado estritamente para **progresso positivo, recordes (PRs) e metas batidas**.

---

## 2. Paleta de Cores (Design Tokens)

| Token / Papel | Valor Hex / RGBA | Classe Tailwind / CSS Var | Uso Principal |
| :--- | :--- | :--- | :--- |
| **Canvas Principal** | `#100F0F` | `bg-[#100F0F]` / `var(--background)` | Fundo global de todas as telas (incluindo Login e Onboarding) |
| **Surface / Card Escuro** | `#151413` | `bg-[#151413]` / `var(--card)` | Cards principais, containers e bottom-sheets escuros |
| **Borda Padrão de Card** | `rgba(255, 255, 255, 0.08)` | `border border-white/[0.08]` | Contorno padrão obrigatório em todos os cards `#151413` |
| **Surface Destaque Claro** | `#F4F4F0` | `bg-[#f4f4f0]` | Cards hero de destaque e modais de formulário (quebra visual intencional) |
| **Hover / Sub-superfície** | `rgba(255, 255, 255, 0.04–0.06)` | `hover:bg-white/[0.04]` | Estados hover e itens internos sobre `#151413` |
| **Acento Primário (Âmbar)** | `#F59E0B` | `bg-[#f59e0b]` / `text-[#f59e0b]` | Abas ativas, controles selecionados, foco de input, ícones de destaque |
| **Acento Suave (Âmbar Claro)** | `#FFB95F` | `text-[#ffb95f]` / `bg-[#ffb95f]` | Eyebrows, badges translúcidos, círculo interno dos botões pill |
| **Semântica Positiva (PR/Meta)** | `#D3E156` | `text-[#d3e156]` / `bg-[#d3e156]` | Recordes (PRs), ganhos percentuais (`+X%`), séries concluídas, metas batidas |
| **Destrutivo / Queda** | `#FF6E61` | `text-[#ff6e61]` / `bg-[#ff6e61]` | Exclusão, descarte, logout, regressão de carga |
| **Texto Primário** | `#F8FAFC` | `text-[#f8fafc]` | Títulos, nomes de exercícios, métricas principais |
| **Texto Secundário** | `#94A3B8` | `text-[#94a3b8]` | Subtítulos, labels, metadados |
| **Texto Muted** | `#64748B` | `text-[#64748b]` | Placeholders, legendas, datas secundárias |

---

## 3. Tipografia & Hierarquia

- **Títulos e Métricas (`font-heading`)**: **Oswald** (`500`, `600`, `700`), `uppercase` em títulos de seção e CTAs.
- **Interface (`font-sans`)**: **Inter** (`400`, `500`, `600`, `700`).
- **Números / Cronômetro (`font-mono`)**: Monospace tabular para cargas (`kg`), séries, reps, datas e cronômetro.

### Escala Mobile (`max-w-md`)
- **Eyebrow**: `10px–11px`, `uppercase`, `font-bold`, `tracking-[0.8px]`, `#FFB95F` ou `#94A3B8`.
- **Título de Página (`H1`)**: `24px–26px`, `font-heading font-bold uppercase`, `#F8FAFC`.
- **Título de Seção (`H2`/`H3`)**: `17px–18px`, `font-heading font-semibold uppercase`, `#F8FAFC`.
- **Corpo / Subtítulo**: `12px–14px`, `#94A3B8`.

---

## 4. Espaçamento, Geometria & Camadas (`z-index`)

- **Container Mobile-First**: `max-w-md mx-auto`, padding horizontal `16px` (`px-4`), padding inferior `112px` (`pb-28`) para respirar acima da navbar fixa.
- **Espaçamento entre Seções Principais**: **`32px` (`space-y-8`)** em todos os `<main>` das páginas.
- **Border Radius Padronizado**:
  - **Cards principais**: `16px` (`rounded-[16px]`).
  - **Subcards, inputs e controles internos**: `12px` (`rounded-[12px]`).
  - **Modais / Bottom-sheets**: `24px` (`rounded-[24px]` ou `rounded-t-[24px]`).
  - **Botões CTAs, filtros e switchers**: `9999px` (`rounded-full`).
- **Hierarquia de Camadas (`z-index`)**:
  - `z-30`: Cabeçalho global (`AppHeader`).
  - `z-50`: Barra de navegação inferior (`BottomNavigation`).
  - `z-[60]`: Modais e bottom-sheets (sempre acima da navbar, com `pb-[max(1rem,env(safe-area-inset-bottom))]`).
  - `z-[70]`: Sub-modais (GIF de exercício, lightbox de fotos).

---

## 5. Padrões de Componentes

### 5.1. Botões
- **CTA Primário (sobre fundo escuro)**: Pill branco (`bg-[#f8fafc] hover:bg-white text-[#100F0F] font-heading font-semibold uppercase rounded-full min-h-[46px]`) com círculo de ação âmbar (`bg-[#ffb95f]`) à direita.
- **CTA Primário (sobre modal claro `#F4F4F0`)**: Pill preto (`bg-black hover:bg-[#151413] text-[#f8fafc] rounded-full`) com círculo âmbar (`bg-[#ffb95f]`).
- **Ação Secundária / Compacta**: Translúcido âmbar (`bg-[#f59e0b]/15 border border-[#f59e0b]/30 text-[#ffb95f]`) ou sólido âmbar (`bg-[#f59e0b] text-[#100F0F]`).

### 5.2. Navegação Global
- **`AppHeader` (3 elementos)**: Logo `ClipzBodyBadge` → `/dashboard`, Badge de Ofensiva (`✓ X dias`) → `/streak`, Avatar do Usuário (foto Google/customizada) → `/profile`.
- **`BottomNavigation` (5 abas)**: `Início` (`/dashboard`), `Treinos` (`/workouts`), `Evolução` (`/evolution` — switch Força / Medidas), `Análises` (`/insights`), `Histórico` (`/history`).

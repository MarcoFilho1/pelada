CREATE TYPE "public"."situacao_mensalidade" AS ENUM('aberta', 'paga', 'dispensada', 'oferta', 'retirada', 'cancelada');--> statement-breakpoint
CREATE TABLE "mensalidade_avisos" (
	"mes" text NOT NULL,
	"chave" text NOT NULL,
	"quando" timestamp with time zone NOT NULL,
	CONSTRAINT "mensalidade_avisos_mes_chave_pk" PRIMARY KEY("mes","chave")
);
--> statement-breakpoint
CREATE TABLE "mensalidade_comprovantes" (
	"id" serial PRIMARY KEY NOT NULL,
	"mes" text NOT NULL,
	"codigo" text,
	"mensagem_id" text NOT NULL,
	"mensalidade_id" integer,
	"pagador" text,
	"valor_centavos" integer,
	"quando" timestamp with time zone NOT NULL,
	"situacao" text NOT NULL,
	CONSTRAINT "mensalidade_comprovantes_codigo_unique" UNIQUE("codigo"),
	CONSTRAINT "mensalidade_comprovantes_mensagem_id_unique" UNIQUE("mensagem_id")
);
--> statement-breakpoint
CREATE TABLE "mensalidade_config" (
	"id" text PRIMARY KEY NOT NULL,
	"valor_centavos" integer NOT NULL,
	"recebedor" text,
	"atualizado_em" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidade_interessados" (
	"jogador_id" integer PRIMARY KEY NOT NULL,
	"desde" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidade_meses" (
	"mes" text PRIMARY KEY NOT NULL,
	"valor_centavos" integer NOT NULL,
	"vencimento" text NOT NULL,
	"aberta_em" timestamp with time zone NOT NULL,
	"sem_lembrete" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidade_mudancas" (
	"id" serial PRIMARY KEY NOT NULL,
	"quando" timestamp with time zone NOT NULL,
	"quem" text NOT NULL,
	"descricao" text NOT NULL,
	"antes" text NOT NULL,
	"desfeita" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidade_perguntas" (
	"para" text PRIMARY KEY NOT NULL,
	"dados" text NOT NULL,
	"criada_em" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidade_recados" (
	"id" serial PRIMARY KEY NOT NULL,
	"para" text NOT NULL,
	"partes" text NOT NULL,
	"quando" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mensalidades" (
	"id" serial PRIMARY KEY NOT NULL,
	"mes" text NOT NULL,
	"jogador_id" integer NOT NULL,
	"valor_centavos" integer NOT NULL,
	"vencimento" text NOT NULL,
	"situacao" "situacao_mensalidade" DEFAULT 'aberta' NOT NULL,
	"paga_em" timestamp with time zone,
	"origem" text,
	"marcada_por" text,
	"pausada_ate" text,
	"oferta_ate" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mensalidade_comprovantes" ADD CONSTRAINT "mensalidade_comprovantes_mensalidade_id_mensalidades_id_fk" FOREIGN KEY ("mensalidade_id") REFERENCES "public"."mensalidades"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensalidade_interessados" ADD CONSTRAINT "mensalidade_interessados_jogador_id_jogadores_id_fk" FOREIGN KEY ("jogador_id") REFERENCES "public"."jogadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensalidades" ADD CONSTRAINT "mensalidades_jogador_id_jogadores_id_fk" FOREIGN KEY ("jogador_id") REFERENCES "public"."jogadores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mensalidades_mes_jogador_uniq" ON "mensalidades" USING btree ("mes","jogador_id");
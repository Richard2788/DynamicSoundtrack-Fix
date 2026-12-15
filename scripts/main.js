/**
 * Dynamic Soundtrack v5.5 — motor de transições suaves Bedrock 26.70
 * Alinhado aos eventos do Resource Pack atual.
 *
 * Motor de transições v5.5:
 * - Transição sequencial por SoundInstance: fade-out, silêncio e nova faixa.
 * - Fallback sequencial com stopMusic + gap seguro quando SoundInstance não está disponível.
 * - Geração por jogador para invalidar callbacks atrasados.
 * - Se a nova faixa falhar, o estado permanece em silêncio; não há replay antigo.
 */

import {
  world,
  system,
  GameMode,
  WeatherType,
  EntityDamageCause,
  BlockVolume
} from "@minecraft/server";
import { ActionFormData } from "@minecraft/server-ui";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

const CONFIG = {
  /** Intervalo do loop principal (ticks). 10 = 0,5 s */
  checkIntervalTicks: 10, // 0.5 s por ciclo
  /**
   * Ciclos estáveis com a MESMA situação antes de trocar a música.
   * 10 × 0,5 s = 5 s (pedido: nova situação deve permanecer 5 s).
   */
  situationHoldCycles: 10, // 10 × 0.5 s = 5 s (só biomas/ambiente)

  /** 6 segundos exatos após cada hit real (20 ticks = 1 segundo). */
  combatDurationTicks: 120,

  /** Silêncio mínimo entre encerrar uma faixa e iniciar a próxima. */
  stopToPlayGapTicks: 4,
  /** Intervalo entre tentativas quando playMusic lança uma exceção. */
  retryGapTicks: 12,
  /** Volume-base enviado ao motor de áudio. */
  volume: 0.85,
  /**
   * Duração do crossfade por classe de situação (segundos).
   * Valores iniciais de projeto, ajustáveis após teste in-game.
   */
  transitions: {
    ambient: 1.5,
    weather: 1.0,
    structure: 1.0,
    combat: 0.4,
    chase: 0.3,
    boss: 0.2,
    death: 0.5
  },
  /** Situações urgentes iniciam a nova faixa no próximo tick. */
  immediateSwitchOptions: { delayTicks: 1 },
  /**
   * Trial Chambers: prioridade > combate.
   * Exige bloco exclusivo num raio E mob no mesmo raio.
   */
  trialChambers: {
    radius: 20,
    /** Cache da deteção (ticks de jogo via system.currentTick) */
    cacheTicks: 20,
    exclusiveBlocks: [
      "minecraft:trial_spawner",
      "minecraft:vault",
      "minecraft:ominous_vault",
      "minecraft:heavy_core"
    ]
  },
  combatDamageCauses: [
    EntityDamageCause.entityAttack,
    EntityDamageCause.projectile,
    EntityDamageCause.entityExplosion,
    EntityDamageCause.magic,
    EntityDamageCause.thorns,
    EntityDamageCause.sonicBoom,
    EntityDamageCause.maceSmash
  ],

  /**
   * Deteção de perseguição (chase): mob hostil visto pelo jogador E se
   * aproximando dele. A API de script do Bedrock não expõe o alvo de IA de
   * um mob (não existe "mob.target"), então usamos um heurístico: mob da
   * família "monster" dentro do raio, dentro do campo de visão do jogador,
   * sem bloco no meio (getBlockFromRay), e cuja distância caiu desde a
   * última amostra do loop principal (0,5 s).
   */
  chase: {
    /** Raio de busca de mobs hostis, em blocos. */
    radius: 20,
    /** Campo de visão total (graus) considerado "o jogador está vendo". */
    fovDegrees: 100,
    /** Precisa cair pelo menos isso (blocos) entre amostras para contar como "se aproximando". */
    approachEpsilon: 0.05,
    /**
     * Ciclos sem deteção positiva antes de sair de "chase" (evita
     * cintilação quando o mob some da visão/raio por 1 amostra).
     * 6 × 0,5 s = 3 s.
     */
    holdCycles: 6
  },

  /**
   * Mapa situação → evento de som do RP (1 evento = playlist do sound_definitions).
   * Só eventos existentes no pack atual.
   */
  situationToEvent: {
    overworld_day: "dst.music.overworld.day",
    overworld_night: "dst.music.overworld.night",
    overworld_forest_day: "dst.music.overworld.forest_day",
    overworld_forest_night: "dst.music.overworld.forest_night",
    overworld_jungle_day: "dst.music.overworld.jungle_day",
    overworld_jungle_night: "dst.music.overworld.jungle_night",
    overworld_savanna_day: "dst.music.overworld.savanna_day",
    overworld_savanna_night: "dst.music.overworld.savanna_night",
    overworld_snow_day: "dst.music.overworld.snow_day",
    overworld_snow_night: "dst.music.overworld.snow_night",
    overworld_cherry_day: "dst.music.overworld.cherry_day",
    overworld_cherry_night: "dst.music.overworld.cherry_night",
    overworld_pale_garden_day: "dst.music.overworld.pale_garden_day",
    overworld_pale_garden_night: "dst.music.overworld.pale_garden_night",
    overworld_desert_day: "dst.music.overworld.desert_day",
    overworld_desert_night: "dst.music.overworld.desert_night",
    overworld_ocean_day: "dst.music.overworld.ocean_day",
    overworld_ocean_night: "dst.music.overworld.ocean_night",
    overworld_cave_day: "dst.music.overworld.cave_day",
    overworld_cave_night: "dst.music.overworld.cave_night",
    overworld_deep_dark_day: "dst.music.overworld.deep_dark_day",
    overworld_deep_dark_night: "dst.music.overworld.deep_dark_night",
    overworld_mountain_day: "dst.music.overworld.mountain_day",
    overworld_mountain_night: "dst.music.overworld.mountain_night",
    // Variantes futuras de vila seguem village_<bioma>_<day|night> e só
    // devem ser adicionadas quando o mesmo evento existir no Resource Pack.
    village_day: "dst.music.situation.village_day",
    village_night: "dst.music.situation.village_night",
    overworld_creative: "dst.music.overworld.day",
    nether_general: "dst.music.nether.general",
    nether_soulsand: "dst.music.nether.soulsand",
    nether_basalt: "dst.music.nether.basalt",
    nether_crimson: "dst.music.nether.crimson",
    nether_warped: "dst.music.nether.warped",
    end_general: "dst.music.end.general",
    end_boss: "dst.music.end.boss",
    combat: "dst.music.situation.combat",
    combat_overworld_day: "dst.music.situation.combat_overworld_day",
    combat_overworld_night: "dst.music.situation.combat_overworld_night",
    combat_overworld_forest_day: "dst.music.situation.combat_overworld_forest_day",
    combat_overworld_forest_night: "dst.music.situation.combat_overworld_forest_night",
    combat_overworld_jungle_day: "dst.music.situation.combat_overworld_jungle_day",
    combat_overworld_jungle_night: "dst.music.situation.combat_overworld_jungle_night",
    combat_overworld_savanna_day: "dst.music.situation.combat_overworld_savanna_day",
    combat_overworld_savanna_night: "dst.music.situation.combat_overworld_savanna_night",
    combat_overworld_snow_day: "dst.music.situation.combat_overworld_snow_day",
    combat_overworld_snow_night: "dst.music.situation.combat_overworld_snow_night",
    combat_overworld_cherry_day: "dst.music.situation.combat_overworld_cherry_day",
    combat_overworld_cherry_night: "dst.music.situation.combat_overworld_cherry_night",
    combat_overworld_pale_garden_day: "dst.music.situation.combat_overworld_pale_garden_day",
    combat_overworld_pale_garden_night: "dst.music.situation.combat_overworld_pale_garden_night",
    combat_overworld_desert_day: "dst.music.situation.combat_overworld_desert_day",
    combat_overworld_desert_night: "dst.music.situation.combat_overworld_desert_night",
    combat_overworld_ocean_day: "dst.music.situation.combat_overworld_ocean_day",
    combat_overworld_ocean_night: "dst.music.situation.combat_overworld_ocean_night",
    combat_overworld_cave_day: "dst.music.situation.combat_overworld_cave_day",
    combat_overworld_cave_night: "dst.music.situation.combat_overworld_cave_night",
    combat_overworld_deep_dark_day: "dst.music.situation.combat_overworld_deep_dark_day",
    combat_overworld_deep_dark_night: "dst.music.situation.combat_overworld_deep_dark_night",
    combat_overworld_mountain_day: "dst.music.situation.combat_overworld_mountain_day",
    combat_overworld_mountain_night: "dst.music.situation.combat_overworld_mountain_night",
    combat_village_day: "dst.music.situation.combat_village_day",
    combat_village_night: "dst.music.situation.combat_village_night",
    combat_nether_general: "dst.music.situation.combat_nether_general",
    combat_nether_soulsand: "dst.music.situation.combat_nether_soulsand",
    combat_nether_basalt: "dst.music.situation.combat_nether_basalt",
    combat_nether_crimson: "dst.music.situation.combat_nether_crimson",
    combat_nether_warped: "dst.music.situation.combat_nether_warped",
    combat_end_general: "dst.music.situation.combat_end_general",
    combat_trial_chambers: "dst.music.situation.combat_trial_chambers",
    combat_underwater: "dst.music.situation.combat_underwater",
    chase: "dst.music.situation.chase",
    chase_overworld_day: "dst.music.situation.chase_overworld_day",
    chase_overworld_night: "dst.music.situation.chase_overworld_night",
    chase_overworld_forest_day: "dst.music.situation.chase_overworld_forest_day",
    chase_overworld_forest_night: "dst.music.situation.chase_overworld_forest_night",
    chase_overworld_jungle_day: "dst.music.situation.chase_overworld_jungle_day",
    chase_overworld_jungle_night: "dst.music.situation.chase_overworld_jungle_night",
    chase_overworld_savanna_day: "dst.music.situation.chase_overworld_savanna_day",
    chase_overworld_savanna_night: "dst.music.situation.chase_overworld_savanna_night",
    chase_overworld_snow_day: "dst.music.situation.chase_overworld_snow_day",
    chase_overworld_snow_night: "dst.music.situation.chase_overworld_snow_night",
    chase_overworld_cherry_day: "dst.music.situation.chase_overworld_cherry_day",
    chase_overworld_cherry_night: "dst.music.situation.chase_overworld_cherry_night",
    chase_overworld_pale_garden_day: "dst.music.situation.chase_overworld_pale_garden_day",
    chase_overworld_pale_garden_night: "dst.music.situation.chase_overworld_pale_garden_night",
    chase_overworld_desert_day: "dst.music.situation.chase_overworld_desert_day",
    chase_overworld_desert_night: "dst.music.situation.chase_overworld_desert_night",
    chase_overworld_ocean_day: "dst.music.situation.chase_overworld_ocean_day",
    chase_overworld_ocean_night: "dst.music.situation.chase_overworld_ocean_night",
    chase_overworld_cave_day: "dst.music.situation.chase_overworld_cave_day",
    chase_overworld_cave_night: "dst.music.situation.chase_overworld_cave_night",
    chase_overworld_deep_dark_day: "dst.music.situation.chase_overworld_deep_dark_day",
    chase_overworld_deep_dark_night: "dst.music.situation.chase_overworld_deep_dark_night",
    chase_overworld_mountain_day: "dst.music.situation.chase_overworld_mountain_day",
    chase_overworld_mountain_night: "dst.music.situation.chase_overworld_mountain_night",
    chase_village_day: "dst.music.situation.chase_village_day",
    chase_village_night: "dst.music.situation.chase_village_night",
    chase_trial_chambers: "dst.music.situation.chase_trial_chambers",
    chase_nether_general: "dst.music.situation.chase_nether_general",
    chase_nether_soulsand: "dst.music.situation.chase_nether_soulsand",
    chase_nether_basalt: "dst.music.situation.chase_nether_basalt",
    chase_nether_crimson: "dst.music.situation.chase_nether_crimson",
    chase_nether_warped: "dst.music.situation.chase_nether_warped",
    chase_end_general: "dst.music.situation.chase_end_general",
    chase_underwater: "dst.music.situation.chase_underwater",
    warden: "dst.music.situation.warden",
    wither: "dst.music.situation.wither",
    rain: "dst.music.situation.rain",
    sunrise: "dst.music.situation.sunrise",
    sunset: "dst.music.situation.sunset",
    thunder: "dst.music.situation.thunder",
    underwater: "dst.music.situation.underwater",
    trial_chambers: "dst.music.situation.trial_chambers",
    death_screen: "dst.music.situation.death_screen",

    // Situações sem música dedicada ainda — cada uma com evento PRÓPRIO no
    // RP (mesmo vazio). Sem fallback automático: se não houver faixa, a
    // situação fica em silêncio até você registrar áudio real nela.
    amethyst_geode: "dst.music.situation.amethyst_geode",
    structure_mansion: "dst.music.situation.structure_mansion",
    structure_ancient_city: "dst.music.situation.structure_ancient_city",
    structure_monument: "dst.music.situation.structure_monument",
    structure_shipwreck: "dst.music.situation.structure_shipwreck",
    structure_bastion: "dst.music.situation.structure_bastion",
    structure_fortress: "dst.music.situation.structure_fortress",
    structure_outpost: "dst.music.situation.structure_outpost",
    structure_stronghold: "dst.music.situation.structure_stronghold",
    structure_end_city: "dst.music.situation.structure_end_city",
    structure_temple: "dst.music.situation.structure_temple",
    structure_ocean_ruins: "dst.music.situation.structure_ocean_ruins",
    structure_trail_ruins: "dst.music.situation.structure_trail_ruins",
    structure_mineshaft: "dst.music.situation.structure_mineshaft",
    structure_ruined_portal: "dst.music.situation.structure_ruined_portal",
    structure_buried_treasure: "dst.music.situation.structure_buried_treasure"
  },

  biomeGroups: {
    forest: [
      "forest", "forest_hills",
      "birch_forest", "birch_forest_hills", "birch_forest_mutated", "birch_forest_hills_mutated",
      "old_growth_birch_forest",
      "dark_forest", "roofed_forest", "roofed_forest_mutated",
      "flower_forest",
      "taiga", "taiga_hills", "taiga_mutated",
      "old_growth_pine_taiga", "old_growth_spruce_taiga",
      "mega_taiga", "mega_taiga_hills",
      "redwood_taiga_mutated", "redwood_taiga_hills_mutated",
      "mangrove_swamp", "swamp", "swampland", "swampland_mutated"
    ],
    jungle: [
      "jungle", "jungle_hills", "jungle_mutated", "jungle_edge", "jungle_edge_mutated",
      "sparse_jungle", "bamboo_jungle", "bamboo_jungle_hills"
    ],
    savanna: [
      "savanna", "savanna_plateau", "savanna_mutated", "savanna_plateau_mutated",
      "windswept_savanna"
    ],
    snow: [
      "snowy_taiga", "cold_taiga", "cold_taiga_hills", "cold_taiga_mutated",
      "snowy_plains", "ice_plains", "ice_plains_spikes", "ice_spikes",
      "ice_mountains", "snowy_slopes", "frozen_peaks", "grove",
      "frozen_river", "snowy_beach", "cold_beach",
      "frozen_ocean", "deep_frozen_ocean", "legacy_frozen_ocean"
    ],
    cherry: ["cherry_grove"],
    pale_garden: ["pale_garden"],
    desert: [
      "desert", "desert_hills",
      "badlands", "eroded_badlands", "wooded_badlands",
      "mesa", "mesa_bryce", "mesa_plateau", "mesa_plateau_mutated",
      "mesa_plateau_stone", "mesa_plateau_stone_mutated"
    ],
    ocean: [
      "ocean", "deep_ocean",
      "cold_ocean", "deep_cold_ocean",
      "lukewarm_ocean", "deep_lukewarm_ocean",
      "warm_ocean", "deep_warm_ocean",
      "river", "beach", "stony_shore", "stone_beach"
    ],
    mountain: [
      "windswept_hills", "windswept_forest", "windswept_gravelly_hills",
      "extreme_hills", "extreme_hills_edge", "extreme_hills_mutated",
      "extreme_hills_plus_trees", "extreme_hills_plus_trees_mutated",
      "meadow", "jagged_peaks", "stony_peaks"
    ],
    // Bedrock 26.70: minecraft:ice_caves (normalizado sem namespace em getBiomeId).
    cave: ["lush_caves", "dripstone_caves", "sulfur_caves", "ice_caves"],
    deep_dark: ["deep_dark"],
    nether_soulsand: ["soul_sand_valley", "soulsand_valley"],
    nether_basalt: ["basalt_deltas"],
    nether_crimson: ["crimson_forest"],
    nether_warped: ["warped_forest"]
  },

  /**
   * Buraco de ametista: não é uma "estrutura" gerada (jigsaw) — é uma feature
   * de terreno, então getGeneratedStructures() (beta) não a devolve. O método
   * mais confiável continua sendo o mesmo já usado para trial chambers:
   * bloco exclusivo por perto via containsBlock(). budding_amethyst e os
   * amethyst_cluster/bud são exclusivos da geração natural de geodos.
   */
  amethystGeode: {
    radius: 12,
    cacheTicks: 20,
    exclusiveBlocks: [
      "minecraft:budding_amethyst",
      "minecraft:amethyst_cluster",
      "minecraft:large_amethyst_bud",
      "minecraft:medium_amethyst_bud",
      "minecraft:small_amethyst_bud"
    ]
  },

  /**
   * Reforço específico para Ancient City: getGeneratedStructures() (beta)
   * parece só reconhecer a posição dentro do volume "núcleo" registrado da
   * estrutura — as cidades ancestrais têm túneis de acesso longos fora
   * desse núcleo, onde a deteção por API falha e cai pro fallback genérico
   * de caverna/deep dark (relatado pelo usuário). reinforced_deepslate é
   * exclusivo da geração natural de Ancient City (não aparece em nenhuma
   * outra estrutura/bioma) — mesmo método já comprovado em trial chambers e
   * no buraco de ametista, e funciona independente da API beta.
   */
  ancientCityBlocks: {
    radius: 32,
    cacheTicks: 20,
    exclusiveBlocks: ["minecraft:reinforced_deepslate"]
  },

  /**
   * Todas as estruturas que getGeneratedStructures() expõe atualmente em
   * @minecraft/vanilla-data. A API agrupa as variantes de templo (pirâmide
   * do deserto, templo da selva, cabana do pântano e iglu) em `temple`, e
   * também agrupa as ruínas oceânicas em `ruins`; não há como distingui-las
   * com precisão sem heurísticas de blocos que geram falsos positivos.
   *
   * Vila continua sendo resolvida em resolveAmbientContext() para preservar
   * as faixas village_day/village_night. Trial Chambers recebe prioridade 3
   * quando ativa; fora de combate, entra aqui como estrutura normal.
   */
  structureFeatures: {
    "minecraft:mansion": "structure_mansion",
    "minecraft:ancient_city": "structure_ancient_city",
    "minecraft:monument": "structure_monument",
    "minecraft:shipwreck": "structure_shipwreck",
    "minecraft:bastion_remnant": "structure_bastion",
    "minecraft:fortress": "structure_fortress",
    "minecraft:pillager_outpost": "structure_outpost",
    "minecraft:stronghold": "structure_stronghold",
    "minecraft:end_city": "structure_end_city",
    "minecraft:temple": "structure_temple",
    "minecraft:ruins": "structure_ocean_ruins",
    "minecraft:trail_ruins": "structure_trail_ruins",
    "minecraft:mineshaft": "structure_mineshaft",
    "minecraft:ruined_portal": "structure_ruined_portal",
    "minecraft:buried_treasure": "structure_buried_treasure",
    "minecraft:trial_chambers": "trial_chambers"
  },

  /**
   * EXCEÇÃO ÚNICA: vila é a única estrutura com música por horário. Todas
   * as demais estruturas — atuais e futuras — usam uma situação única, sem
   * sufixos _day/_night. A vila é resolvida no contexto ambiente para manter
   * a prioridade contextual já definida pela cascata de situações.
   */
  timeAwareStructureSituations: {
    "minecraft:village": { day: "village_day", night: "village_night" }
  },

  /**
   * Candidatos de bioma para vilas. Quando a situação correspondente estiver
   * registrada em situationToEvent, ela vence a faixa genérica atual. Assim,
   * adicionar `village_desert_day`, por exemplo, não exige alterar a lógica.
   * "plains" é o padrão para planícies e para biomas sem grupo específico.
   */
  villageBiomeGroups: [
    "forest", "jungle", "savanna", "snow", "cherry", "pale_garden",
    "desert", "ocean", "mountain"
  ],

  /**
   * Ordem determinística quando o motor informa estruturas sobrepostas
   * (por exemplo, mineshaft dentro de stronghold). A mais específica vence;
   * assim a música não oscila conforme a ordem interna da API.
   */
  structureFeaturePriority: [
    "minecraft:ancient_city",
    "minecraft:trial_chambers",
    "minecraft:end_city",
    "minecraft:bastion_remnant",
    "minecraft:fortress",
    "minecraft:stronghold",
    "minecraft:mansion",
    "minecraft:monument",
    "minecraft:pillager_outpost",
    "minecraft:temple",
    "minecraft:trail_ruins",
    "minecraft:shipwreck",
    "minecraft:ruins",
    "minecraft:ruined_portal",
    "minecraft:buried_treasure",
    "minecraft:mineshaft"
  ],

  /**
   * Ponto de extensão para conteúdo futuro ou add-ons. Ao incluir um ID
   * aqui, inclua também sua situação em situationToEvent. IDs desconhecidos
   * são detectados e avisados no log, mas não recebem fallback automático:
   * isso evita tocar uma faixa errada ou chamar um evento inexistente.
   */
  futureStructureFeatures: {
    // "minecraft:nova_estrutura": "structure_nova_estrutura"
  }
};

// ---------------------------------------------------------------------------
// Estado e utilitários
// ---------------------------------------------------------------------------

const playerStates = new Map();
let overworldWeather = "Clear";
const unconfiguredStructureFeaturesLogged = new Set();

function getState(player) {
  let state = playerStates.get(player.id);
  if (!state) {
    state = {
      enabled: true,
      currentSituation: null,
      currentEvent: null,
      currentSoundInstance: null,
      retiringSoundInstances: new Set(),
      desiredEvent: null,
      pendingEvent: null,
      situationCycles: 0,
      combatUntilTick: 0,
      lastCombatHit: null,
      isDead: false,
      switchGeneration: 0,
      switching: false,
      trialCache: null,
      trialStructureCache: null,
      chaseDistances: new Map(),
      chaseUntilTick: 0,
      biomeCacheTick: -1,
      biomeCacheValue: "",
      geodeCache: null,
      ancientCityCache: null,
      structuresCacheTick: -1,
      structuresCacheValue: null
    };
    playerStates.set(player.id, state);
  }
  return state;
}

function isPlayerUsable(player) {
  try {
    return !!player && player.isValid !== false && !!player.location;
  } catch {
    return false;
  }
}

function stripNamespace(id) {
  const value = String(id || "");
  return (value.includes(":") ? value.slice(value.indexOf(":") + 1) : value).toLowerCase();
}

/**
 * Feature-detection das APIs experimentais (Script API 2.12.0), testada
 * uma única vez e cacheada — nunca assumimos disponibilidade. Se o mundo não
 * tiver o experimento "Beta APIs" ligado, essas funções não existem no
 * objeto (não é um erro, é undefined), e cada recurso cai no seu fallback
 * sem beta automaticamente, sem quebrar nada.
 */
const BETA = {
  generatedStructures: null,
  entityTarget: null
};

function supportsGeneratedStructures(dimension) {
  if (BETA.generatedStructures !== null) return BETA.generatedStructures;
  BETA.generatedStructures = typeof dimension.getGeneratedStructures === "function";
  if (!BETA.generatedStructures) {
    console.warn("[DST] Dimension.getGeneratedStructures indisponível (API experimental; requer o experimento Beta APIs ligado no mundo). Deteção de estruturas ficará desativada até ativar.");
  }
  return BETA.generatedStructures;
}

function supportsEntityTarget(entity) {
  if (BETA.entityTarget !== null) return BETA.entityTarget;
  try {
    // "in" detecta a propriedade opcional mesmo quando o mob não tem alvo.
    BETA.entityTarget = !!entity && "target" in entity;
  } catch {
    BETA.entityTarget = false;
  }
  if (!BETA.entityTarget) {
    console.warn("[DST] Entity.target indisponível (API experimental; requer o experimento Beta APIs ligado). Chase usará só o heurístico de visão+aproximação.");
  }
  return BETA.entityTarget;
}

function inGroup(biomeId, group) {
  const groupIds = CONFIG.biomeGroups[group];
  return !!groupIds && groupIds.includes(biomeId);
}

/**
 * Sem fallback automático (pedido explícito do usuário: "nunca faça
 * fallback automático, isso apenas causa trabalho"). Cada situação tem seu
 * próprio evento em CONFIG.situationToEvent, mesmo que esse evento esteja
 * vazio no RP — nesse caso a situação fica em silêncio até você registrar
 * uma faixa real nela, sem reaproveitar automaticamente a trilha de outro
 * contexto.
 */
function eventForSituation(situation) {
  return CONFIG.situationToEvent[situation] || null;
}

/** Retorna a variante horária somente para estruturas declaradas na exceção. */
function timeAwareStructureSituation(featureId) {
  const variants = CONFIG.timeAwareStructureSituations[String(featureId || "").toLowerCase()];
  if (!variants) return null;
  return isDaytime() ? variants.day : variants.night;
}

function villageBiomeKey(player, state) {
  const biomeId = getBiomeId(player, state);
  for (const group of CONFIG.villageBiomeGroups) {
    if (inGroup(biomeId, group)) return group;
  }
  return "plains";
}

/**
 * Vilas sempre variam por horário. As faixas atuais são genéricas
 * (village_day/village_night); ao adicionar um evento de bioma ao mapa, ele
 * passa a valer automaticamente, sem tentar tocar IDs ainda inexistentes.
 */
function villageSituationFor(player, state) {
  const period = isDaytime() ? "day" : "night";
  const biomeSituation = `village_${villageBiomeKey(player, state)}_${period}`;
  if (eventForSituation(biomeSituation)) return biomeSituation;
  return timeAwareStructureSituation("minecraft:village");
}

function genericVillageSituation(situation) {
  const match = String(situation || "").match(/^village(?:_[a-z_]+)?_(day|night)$/);
  return match ? `village_${match[1]}` : null;
}

function isInCombat(state) {
  return system.currentTick < state.combatUntilTick;
}

function isPlayerInWater(player) {
  try {
    return player.isInWater === true;
  } catch {
    return false;
  }
}

/**
 * Limiares oficiais do enum TimeOfDay da Script API (Sunset=12000,
 * Night=13000, Sunrise=23000) — não são valores inventados, são os mesmos
 * que `world.setTimeOfDay(TimeOfDay.Sunset)` etc. usam internamente.
 * Dia e noite tiveram o intervalo AJUSTADO pra excluir as 2 janelas de
 * transição (1000 ticks cada, 50s reais cada): antes, tudo que não fosse
 * "dia" (0-12000) contava como "noite" num binário só, o que incluía sem
 * distinção o pôr do sol e o nascer do sol. Agora são 4 fases:
 *   dia:          0     a 12000 (exclusive)
 *   pôr do sol:   12000 a 13000 (exclusive)
 *   noite:        13000 a 23000 (exclusive)
 *   nascer do sol: 23000 a 24000/0
 */
const TIME_OF_DAY_TICKS = {
  SUNSET_START: 12000,
  NIGHT_START: 13000,
  SUNRISE_START: 23000
};

function getTimeOfDayPhase() {
  try {
    const t = world.getTimeOfDay();
    if (t >= TIME_OF_DAY_TICKS.SUNRISE_START) return "sunrise";
    if (t >= TIME_OF_DAY_TICKS.NIGHT_START) return "night";
    if (t >= TIME_OF_DAY_TICKS.SUNSET_START) return "sunset";
    return "day";
  } catch {
    return "day";
  }
}

/**
 * Mantém o EXATO mesmo comportamento numérico de antes ([0,12000) = dia,
 * resto = noite) — combate, chase, bioma e vila continuam classificando
 * pôr do sol/nascer do sol como "noite" pro sufixo _day/_night deles, sem
 * mudança de comportamento. getTimeOfDayPhase() só existe pra dar nome às 2
 * fases de transição, que agora têm prioridade própria (ver detectSituation);
 * não redefine o que "dia" significa pros sistemas que já existiam.
 */
function isDaytime() {
  return getTimeOfDayPhase() === "day";
}

function withDayNight(base) {
  return `${base}_${isDaytime() ? "day" : "night"}`;
}

function normalizeWeather(value) {
  if (value === WeatherType.Thunder) return "Thunder";
  if (value === WeatherType.Rain) return "Rain";
  if (value === WeatherType.Clear) return "Clear";
  const text = String(value || "").toLowerCase();
  if (text === "thunder") return "Thunder";
  if (text === "rain") return "Rain";
  if (text === "clear") return "Clear";
  return null;
}

function setOverworldWeather(value) {
  const weather = normalizeWeather(value);
  if (!weather || weather === overworldWeather) return false;
  overworldWeather = weather;
  return true;
}

/**
 * RESOLVIDO NESTA RODADA (antes era uma limitação sem solução na v2.9.0):
 * overworldWeather é atualizado por 2 vias — o evento weatherChange (em
 * TRANSIÇÕES de clima) e probeWeatherFromApi() (leitura direta via
 * dimension.getWeather()). getWeather() só existe a partir de
 * @minecraft/server 2.12.0 (API estável; recursos experimentais dependem do experimento Beta APIs); o
 * manifest deste addon agora declara exatamente essa versão. Isso fecha o
 * buraco que restava: antes, se o mundo já estivesse chovendo QUANDO o
 * script iniciava (reinício de servidor, ou carregar um save em meio a
 * tempestade), não havia transição para o weatherChange disparar, e
 * overworldWeather ficava "Clear" até a próxima mudança natural. Agora
 * probeWeatherFromApi() roda no tick 1 (assim que o script carrega) e lê o
 * clima real direto da API, sem depender de uma transição acontecer.
 * Exige o experimento "Beta APIs" ligado nas configurações do mundo — sem
 * isso, getWeather() não existe e o feature-detection (typeof === "function")
 * abaixo continua fazendo o fallback ser só o evento weatherChange, como
 * antes (não quebra nada, só não fecha esse buraco específico).
 */
function probeWeatherFromApi() {
  try {
    const dimension = world.getDimension("overworld");
    if (typeof dimension.getWeather === "function") {
      return setOverworldWeather(dimension.getWeather());
    }
  } catch {
    // weatherChange remains the primary source on API versions without getWeather.
  }
  return false;
}

function hasNearbyType(player, typeId, maxDistance) {
  try {
    return player.dimension.getEntities({
      location: player.location,
      maxDistance,
      type: typeId
    }).length > 0;
  } catch {
    return false;
  }
}

/**
 * Heurístico de "mob hostil me vendo e perseguindo": a Script API não expõe
 * o alvo de IA do mob, então combinamos 3 sinais por ciclo (0,5 s):
 *  1) mob da família "monster" dentro do raio (dimension.getEntities);
 *  2) dentro do campo de visão do jogador (ângulo entre getViewDirection()
 *     e o vetor jogador→mob) E sem bloco bloqueando (getBlockFromRay);
 *  3) a distância caiu desde a última amostra guardada em state.chaseDistances
 *     (Map por id do mob) — ou seja, o mob está se aproximando, não só parado
 *     ou se afastando por perto.
 * Um pequeno "hold" (CONFIG.chase.holdCycles) evita cintilação quando o mob
 * sai da visão/raio por 1 amostra só.
 */
/**
 * "Mob hostil me vendo e perseguindo": duas condições, cada uma pelo melhor
 * método disponível.
 *  1) O MOB está perseguindo o JOGADOR: com a propriedade Entity.target disponível no runtime,
 *     Entity.target expõe diretamente o alvo de IA do mob (oficial, não é
 *     heurístico) — comparamos mob.target?.id === player.id. Sem a API beta,
 *     caímos no heurístico anterior: a distância do mob caiu desde a última
 *     amostra (state.chaseDistances).
 *  2) O JOGADOR está vendo o mob: ângulo entre getViewDirection() e o vetor
 *     jogador→mob dentro do campo de visão, E getBlockFromRay() sem bloco no
 *     meio. Isso é sempre calculado (não depende de beta).
 * Um pequeno "hold" (CONFIG.chase.holdCycles) evita cintilação quando o mob
 * sai da visão/raio por 1 amostra só.
 */
function isBeingChased(player, state) {
  const now = system.currentTick;
  let chased = false;
  try {
    const eye = player.getHeadLocation();
    const view = player.getViewDirection();
    const nearby = player.dimension.getEntities({
      location: player.location,
      maxDistance: CONFIG.chase.radius,
      families: ["monster"]
    });
    const seenIds = new Set();
    for (const mob of nearby) {
      if (!mob || mob.isValid === false) continue;
      const useTarget = supportsEntityTarget(mob);
      seenIds.add(mob.id);
      const toMob = {
        x: mob.location.x - eye.x,
        y: mob.location.y - eye.y,
        z: mob.location.z - eye.z
      };
      const distance = Math.sqrt(toMob.x * toMob.x + toMob.y * toMob.y + toMob.z * toMob.z);
      const previousDistance = state.chaseDistances.get(mob.id);
      state.chaseDistances.set(mob.id, distance);
      if (distance < 0.05) continue;

      const dir = { x: toMob.x / distance, y: toMob.y / distance, z: toMob.z / distance };
      const dot = view.x * dir.x + view.y * dir.y + view.z * dir.z;
      const angleDeg = Math.acos(Math.min(1, Math.max(-1, dot))) * (180 / Math.PI);
      if (angleDeg > CONFIG.chase.fovDegrees / 2) continue;

      try {
        const hit = player.dimension.getBlockFromRay(eye, dir, { maxDistance: distance });
        if (hit) continue; // linha de visão bloqueada
      } catch {
        // se o raycast falhar, não bloqueia a deteção
      }

      let isChasingMe;
      if (useTarget) {
        try {
          isChasingMe = mob.target != null && mob.target.id === player.id;
        } catch {
          isChasingMe = previousDistance !== undefined && distance < previousDistance - CONFIG.chase.approachEpsilon;
        }
      } else {
        isChasingMe = previousDistance !== undefined && distance < previousDistance - CONFIG.chase.approachEpsilon;
      }
      if (isChasingMe) chased = true;
    }
    for (const id of state.chaseDistances.keys()) {
      if (!seenIds.has(id)) state.chaseDistances.delete(id);
    }
  } catch {
    return now < state.chaseUntilTick;
  }
  if (chased) state.chaseUntilTick = now + CONFIG.chase.holdCycles * CONFIG.checkIntervalTicks;
  return now < state.chaseUntilTick;
}

// ---------------------------------------------------------------------------
// Motor de música
// A geração é a única autoridade para callbacks atrasados: um callback antigo
// jamais altera o estado de uma troca mais nova.
// ---------------------------------------------------------------------------

function stopMusicSafe(player) {
  try {
    player.stopMusic();
  } catch {
    // O jogador pode estar entre entityDie e a death screen.
  }
}

function isControllableSoundInstance(instance) {
  return !!instance &&
    typeof instance.setVolume === "function" &&
    typeof instance.fade === "function" &&
    typeof instance.stop === "function";
}

function stopSoundInstanceSafe(instance) {
  if (!instance || typeof instance.stop !== "function") return false;
  try {
    instance.stop();
    return true;
  } catch {
    return false;
  }
}

function fadeSoundInstanceSafe(instance, seconds, targetVolume) {
  if (!instance || typeof instance.fade !== "function") return false;
  try {
    instance.fade(Math.max(0, seconds), Math.max(0, targetVolume));
    return true;
  } catch {
    return false;
  }
}

const playMusicErrorsLogged = new Set();

function logPlayMusicError(stage, error) {
  const key = `${stage}:${String(error)}`;
  if (playMusicErrorsLogged.has(key)) return;
  playMusicErrorsLogged.add(key);
  console.warn(`[DST] playMusic falhou (${stage}): ${error}`);
}

/**
 * Retorna sucesso e SoundInstance quando disponibilizado pelo runtime.
 * O segundo formato preserva compatibilidade com runtimes que rejeitam a
 * opção volume, sem alterar o volume normal da nova faixa.
 */
function tryPlayMusic(player, eventId) {
  const attempts = [{ loop: true, volume: CONFIG.volume }, { loop: true }];

  for (let i = 0; i < attempts.length; i++) {
    try {
      const instance = player.playMusic(eventId, attempts[i]);
      return { success: true, instance: instance || null };
    } catch (error) {
      logPlayMusicError(`tentativa ${i + 1}/${attempts.length}, ${eventId}`, error);
    }
  }
  return { success: false, instance: null };
}

function isCurrentSwitch(state, generation, eventId) {
  return state.enabled &&
    state.switchGeneration === generation &&
    state.pendingEvent === eventId;
}

function finishSwitch(state, generation, eventId, played, instance = null) {
  if (!isCurrentSwitch(state, generation, eventId)) {
    if (instance) stopSoundInstanceSafe(instance);
    return;
  }
  state.switching = false;
  state.pendingEvent = null;
  if (played) {
    state.currentEvent = eventId;
    state.currentSoundInstance = isControllableSoundInstance(instance) ? instance : null;
  }
}

/**
 * Troca estritamente sequencial: nunca há duas músicas audíveis ao mesmo
 * tempo. Quando há SoundInstance, a antiga sofre fade-out e é encerrada;
 * há um intervalo de silêncio antes da nova começar no volume normal.
 * Todos os callbacks verificam a geração, para que uma troca cancelada não
 * possa parar ou iniciar áudio de uma troca posterior.
 */
function switchToEvent(player, eventId, reason = "situation", options = {}) {
  if (!player || !eventId) return;
  const state = getState(player);
  if (!state.enabled && !options.allowWhileDead) return;
  if (!options.allowWhileDead && !isPlayerUsable(player)) return;

  if (!options.force && state.currentEvent === eventId && !state.switching) return;
  if (!options.force && state.switching && state.pendingEvent === eventId) return;

  const generation = ++state.switchGeneration;
  state.desiredEvent = eventId;
  state.pendingEvent = eventId;
  state.switching = true;

  // Uma troca nova cancela um fade pendente e encerra a instância antiga.
  // Também limpa a referência ativa: ela já não representa música tocando.
  let retiredCurrentInstance = false;
  for (const oldInstance of state.retiringSoundInstances) {
    stopSoundInstanceSafe(oldInstance);
    if (oldInstance === state.currentSoundInstance) retiredCurrentInstance = true;
  }
  state.retiringSoundInstances.clear();
  if (retiredCurrentInstance) {
    state.currentSoundInstance = null;
    state.currentEvent = null;
  }

  const playAttempt = (attempt) => {
    const current = getState(player);
    if (!isCurrentSwitch(current, generation, eventId)) return;
    if (!options.allowWhileDead && !isPlayerUsable(player)) {
      finishSwitch(current, generation, eventId, false);
      return;
    }

    const result = tryPlayMusic(player, eventId);
    if (!result.success) {
      if (attempt < 2) {
        system.runTimeout(() => playAttempt(attempt + 1), CONFIG.retryGapTicks);
      } else {
        finishSwitch(current, generation, eventId, false);
      }
      return;
    }

    // A nova faixa não recebe fade: começa diretamente no volume configurado.
    finishSwitch(current, generation, eventId, true, result.instance);
  };

  const retireCurrentThenPlay = () => {
    const current = getState(player);
    if (!isCurrentSwitch(current, generation, eventId)) return;
    const oldInstance = current.currentSoundInstance;
    const duration = Math.max(0, Number(options.transitionSeconds ?? CONFIG.transitions.ambient) || 0);

    const beginAfterOldStopped = () => {
      const latest = getState(player);
      if (!isCurrentSwitch(latest, generation, eventId)) return;
      if (oldInstance) stopSoundInstanceSafe(oldInstance);
      if (latest.currentSoundInstance === oldInstance) latest.currentSoundInstance = null;
      latest.currentEvent = null;
      // Mesmo nas trocas urgentes existe silêncio depois de parar a faixa.
      system.runTimeout(() => playAttempt(0), Math.max(CONFIG.stopToPlayGapTicks, options.delayTicks ?? 0));
    };

    if (isControllableSoundInstance(oldInstance)) {
      // A instância permanece rastreada durante o fade; uma nova geração pode
      // interrompê-la imediatamente sem que o callback antigo toque no estado.
      if (duration > 0 && fadeSoundInstanceSafe(oldInstance, duration, 0)) {
        current.retiringSoundInstances.add(oldInstance);
        system.runTimeout(() => {
          const latest = getState(player);
          if (!isCurrentSwitch(latest, generation, eventId)) return;
          latest.retiringSoundInstances.delete(oldInstance);
          beginAfterOldStopped();
        }, Math.max(1, Math.ceil(duration * 20)));
        return;
      }
      stopSoundInstanceSafe(oldInstance);
      current.currentSoundInstance = null;
      current.currentEvent = null;
      system.runTimeout(() => playAttempt(0), Math.max(CONFIG.stopToPlayGapTicks, options.delayTicks ?? 0));
      return;
    }

    // Sem handle controlável, stopMusic é a única forma segura de garantir
    // exclusividade. O pequeno gap dá tempo ao runtime de liberar o canal.
    stopMusicSafe(player);
    current.currentSoundInstance = null;
    current.currentEvent = null;
    system.runTimeout(() => playAttempt(0), CONFIG.stopToPlayGapTicks);
  };

  retireCurrentThenPlay();
}

function cancelPendingSwitch(player, stop = false) {
  const state = getState(player);
  state.switchGeneration++;
  state.switching = false;
  state.pendingEvent = null;
  state.desiredEvent = null;
  if (stop) {
    stopSoundInstanceSafe(state.currentSoundInstance);
    stopMusicSafe(player);
    state.currentSoundInstance = null;
    for (const instance of state.retiringSoundInstances) stopSoundInstanceSafe(instance);
    state.retiringSoundInstances.clear();
  }
}

function forceReplay(player) {
  const state = getState(player);
  const eventId = state.currentEvent || state.desiredEvent;
  if (!eventId) return;
  switchToEvent(player, eventId, "replay", { force: true });
}

// Detecção de situação
// ---------------------------------------------------------------------------

function isRelevantTrialMob(entity) {
  const typeId = entity && entity.typeId;
  if (!typeId) return false;
  return ![
    "minecraft:player", "minecraft:item", "minecraft:xp_orb",
    "minecraft:armor_stand", "minecraft:painting", "minecraft:item_frame",
    "minecraft:glow_item_frame", "minecraft:arrow", "minecraft:snowball"
  ].includes(typeId);
}

/**
 * Cache compartilhado de getGeneratedStructures() por tick — trial chambers,
 * vila e a deteção genérica de estruturas usavam essa chamada de forma
 * independente; uma só chamada nativa por ciclo, reaproveitada pelas três.
 * Retorna null quando a API beta não está disponível (sem "Beta APIs" no
 * mundo) — cada chamador então usa seu fallback sem beta.
 */
function getGeneratedStructuresAt(player, state) {
  const now = system.currentTick;
  if (state.structuresCacheTick === now) return state.structuresCacheValue;
  let list = null;
  if (supportsGeneratedStructures(player.dimension)) {
    try {
      list = player.dimension.getGeneratedStructures(player.location) || [];
    } catch {
      list = null;
    }
  }
  state.structuresCacheTick = now;
  state.structuresCacheValue = list;
  return list;
}

/**
 * OTIMIZAÇÃO + MELHOR MÉTODO: a versão anterior sempre variava blocos
 * exclusivos via containsBlock(). Com a API experimental disponível,
 * Dimension.getGeneratedStructures() devolve o nome real da estrutura
 * gerada — método oficial, sem heurística de bloco. Sem a API beta (mundo
 * sem "Beta APIs" ligado), cai no containsBlock() de sempre. O gate por mob
 * (isRelevantTrialMob) continua nos dois casos: ele é o sinal de "a trial
 * está ativa/o jogador não está só no bioma vizinho", não de "existe a
 * estrutura" — são coisas diferentes e a estrutura sozinha não basta.
 */
function isInTrialChambers(player, state) {
  const cfg = CONFIG.trialChambers;
  if (player.dimension.id !== "minecraft:overworld") return false;
  const now = system.currentTick;
  if (state.trialCache && now - state.trialCache.tick < cfg.cacheTicks) {
    return state.trialCache.value;
  }

  let hasMob = false;
  try {
    hasMob = player.dimension.getEntities({
      location: player.location,
      maxDistance: cfg.radius
    }).some(isRelevantTrialMob);
  } catch {
    hasMob = false;
  }
  if (!hasMob) {
    state.trialCache = { tick: now, value: false };
    return false;
  }

  let hasStructure;
  const structures = getGeneratedStructuresAt(player, state);
  if (structures !== null) {
    hasStructure = structures.includes("minecraft:trial_chambers");
  } else {
    try {
      const origin = player.location;
      const r = cfg.radius;
      const volume = new BlockVolume(
        { x: Math.floor(origin.x - r), y: Math.floor(origin.y - r), z: Math.floor(origin.z - r) },
        { x: Math.floor(origin.x + r), y: Math.floor(origin.y + r), z: Math.floor(origin.z + r) }
      );
      hasStructure = player.dimension.containsBlock(volume, { includeTypes: cfg.exclusiveBlocks }, true);
    } catch {
      hasStructure = false;
    }
  }
  const value = hasMob && hasStructure;
  state.trialCache = { tick: now, value };
  return value;
}

/**
 * Detecta a própria Trial Chamber, sem exigir combate. É usada somente como
 * fallback quando getGeneratedStructures() não existe: a rota de prioridade
 * 3 continua exigindo um mob, enquanto a rota genérica de estruturas pode
 * reconhecer a câmara vazia sem Beta APIs.
 */
function isNearTrialChamberStructure(player, state) {
  const cfg = CONFIG.trialChambers;
  if (player.dimension.id !== "minecraft:overworld") return false;
  const now = system.currentTick;
  if (state.trialStructureCache && now - state.trialStructureCache.tick < cfg.cacheTicks) {
    return state.trialStructureCache.value;
  }

  let value = false;
  const structures = getGeneratedStructuresAt(player, state);
  if (structures !== null) {
    value = structures.includes("minecraft:trial_chambers");
  } else {
    try {
      const origin = player.location;
      const r = cfg.radius;
      const volume = new BlockVolume(
        { x: Math.floor(origin.x - r), y: Math.floor(origin.y - r), z: Math.floor(origin.z - r) },
        { x: Math.floor(origin.x + r), y: Math.floor(origin.y + r), z: Math.floor(origin.z + r) }
      );
      value = player.dimension.containsBlock(volume, { includeTypes: cfg.exclusiveBlocks }, true);
    } catch {
      value = false;
    }
  }
  state.trialStructureCache = { tick: now, value };
  return value;
}

/**
 * Buraco de ametista dentro de caverna: é uma FEATURE de terreno, não uma
 * estrutura jigsaw — getGeneratedStructures() não a devolve (confirmado no
 * enum oficial MinecraftFeatureTypes, que não lista geodos). Melhor método
 * disponível continua sendo o mesmo padrão de trial chambers: bloco
 * exclusivo por perto via containsBlock(). budding_amethyst e os
 * amethyst_cluster/bud só geram naturalmente dentro de geodos.
 */
function isInAmethystGeode(player, state) {
  const cfg = CONFIG.amethystGeode;
  const now = system.currentTick;
  if (state.geodeCache && now - state.geodeCache.tick < cfg.cacheTicks) {
    return state.geodeCache.value;
  }
  let value = false;
  try {
    const origin = player.location;
    const r = cfg.radius;
    const volume = new BlockVolume(
      { x: Math.floor(origin.x - r), y: Math.floor(origin.y - r), z: Math.floor(origin.z - r) },
      { x: Math.floor(origin.x + r), y: Math.floor(origin.y + r), z: Math.floor(origin.z + r) }
    );
    value = player.dimension.containsBlock(volume, { includeTypes: cfg.exclusiveBlocks }, true);
  } catch {
    value = false;
  }
  state.geodeCache = { tick: now, value };
  return value;
}

/**
 * Reforço de Ancient City por bloco exclusivo (reinforced_deepslate) — ver
 * comentário em CONFIG.ancientCityBlocks. Mesmo padrão de containsBlock()
 * já usado em isInAmethystGeode/isInTrialChambers.
 */
function isNearAncientCityBlocks(player, state) {
  const cfg = CONFIG.ancientCityBlocks;
  const now = system.currentTick;
  if (state.ancientCityCache && now - state.ancientCityCache.tick < cfg.cacheTicks) {
    return state.ancientCityCache.value;
  }
  let value = false;
  try {
    const origin = player.location;
    const r = cfg.radius;
    const volume = new BlockVolume(
      { x: Math.floor(origin.x - r), y: Math.floor(origin.y - r), z: Math.floor(origin.z - r) },
      { x: Math.floor(origin.x + r), y: Math.floor(origin.y + r), z: Math.floor(origin.z + r) }
    );
    value = player.dimension.containsBlock(volume, { includeTypes: cfg.exclusiveBlocks }, true);
  } catch {
    value = false;
  }
  state.ancientCityCache = { tick: now, value };
  return value;
}

/**
 * Retorna a situação registrada para um ID de estrutura. IDs futuros também
 * chegam aqui: se ainda não houver faixa configurada, registramos o ID uma
 * única vez e mantemos o contexto ambiente, em vez de tentar um evento de
 * som que talvez nem exista no Resource Pack.
 */
function situationForStructureFeature(featureId) {
  const id = String(featureId || "").toLowerCase();
  // Estruturas por horário são resolvidas no ponto de prioridade próprio.
  // Atualmente esta condição só pode ser verdadeira para minecraft:village.
  if (CONFIG.timeAwareStructureSituations[id]) return null;
  const situation = CONFIG.structureFeatures[id] || CONFIG.futureStructureFeatures[id];
  if (situation && eventForSituation(situation)) return situation;

  if (!id) return null;

  if (!unconfiguredStructureFeaturesLogged.has(id)) {
    unconfiguredStructureFeaturesLogged.add(id);
    console.warn(`[DST] Estrutura detectada sem faixa configurada: ${id}. Adicione-a em futureStructureFeatures e situationToEvent.`);
  }
  return null;
}

/**
 * Estruturas geradas: getGeneratedStructures() é a única leitura oficial que
 * identifica a estrutura que contém exatamente a posição do jogador. Ela
 * cobre toda a enumeração vanilla atual; sem a API disponível, somente os
 * reforços seguros por bloco (Ancient City e Trial Chambers) são usados —
 * não inventamos heurísticas para madeira, pedra ou baús, que causariam
 * falsos positivos.
 */
function detectStructureFeature(player, state) {
  const structures = getGeneratedStructuresAt(player, state);
  if (structures) {
    const ids = structures.map((featureId) => String(featureId).toLowerCase());

    // A ordem retornada pela API não é contrato. Prioridade explícita torna a
    // escolha estável nas poucas áreas em que estruturas se sobrepõem.
    for (const featureId of CONFIG.structureFeaturePriority) {
      if (!ids.includes(featureId)) continue;
      const situation = situationForStructureFeature(featureId);
      if (situation) return situation;
    }

    // Também aceita estruturas futuras/add-ons configurados pelo autor.
    for (const featureId of ids) {
      const situation = situationForStructureFeature(featureId);
      if (situation) return situation;
    }
  }
  if (player.dimension.id === "minecraft:overworld" && isNearAncientCityBlocks(player, state)) {
    return "structure_ancient_city";
  }
  if (player.dimension.id === "minecraft:overworld" && isNearTrialChamberStructure(player, state)) {
    return "trial_chambers";
  }
  return null;
}

/**
 * Cacheada por tick (system.currentTick) no state do jogador: detectSituation,
 * resolveAmbientContext e as duas variantes (combat/chase) de resolução de
 * situação chamavam getBiomeId() de forma independente — até 3-4 chamadas
 * nativas a getBiome() por ciclo, para o mesmo jogador, no mesmo instante.
 * Uma só chamada por ciclo é suficiente; as demais reaproveitam o valor.
 */
function getBiomeId(player, state) {
  const now = system.currentTick;
  if (state && state.biomeCacheTick === now) return state.biomeCacheValue;
  let id = "";
  try {
    id = stripNamespace(player.dimension.getBiome(player.location).id);
  } catch {
    id = "";
  }
  if (state) {
    state.biomeCacheTick = now;
    state.biomeCacheValue = id;
  }
  return id;
}

/**
 * Retorna o contexto ambiente já com sufixo _day/_night quando o
 * situationToEvent exige (bioma, estrutura de vila, cave, deep dark,
 * overworld genérico). Nether/end/underwater/trial_chambers não têm
 * variante dia/noite no RP, então ficam planos (sem sufixo).
 * BUG anterior (correção do ChatGPT): esta função devolvia "overworld_forest",
 * "village", "overworld_cave" etc. SEM o sufixo, mas o mapa situationToEvent só
 * tem as chaves com _day/_night — eventForSituation() batia null e updatePlayer()
 * abortava (if (!eventId) return;) sem nunca trocar a faixa. Nenhum bioma tocava.
 *
 * BUG "floresta não detectada": a versão anterior usava `y < 48` como proxy
 * de "estou numa cave". Qualquer vale, ravina ou lago dentro de uma floresta
 * (ou savana, deserto etc.) que dipasse abaixo de y48 virava "cave" mesmo
 * estando a céu aberto. Trocado por getSkyLightLevel(): 0 = sem exposição
 * alguma ao céu (coberto por blocos acima em toda a coluna) — o critério
 * real de "debaixo da terra/de um teto", independente de altitude e do
 * horário (sky light não é afetado pelo escurecer da noite).
 */
function hasOpenSky(player) {
  try {
    return player.dimension.getSkyLightLevel(player.location) > 0;
  } catch {
    return true; // falha no cálculo não deve empurrar o jogador para "cave"
  }
}

function resolveAmbientContext(player, state) {
  const dimensionId = player.dimension.id;
  const biomeId = getBiomeId(player, state);
  if (dimensionId === "minecraft:the_end") return "end_general";
  if (dimensionId === "minecraft:nether") {
    if (inGroup(biomeId, "nether_soulsand")) return "nether_soulsand";
    if (inGroup(biomeId, "nether_basalt")) return "nether_basalt";
    if (inGroup(biomeId, "nether_crimson")) return "nether_crimson";
    if (inGroup(biomeId, "nether_warped")) return "nether_warped";
    return "nether_general";
  }
  // Trial Chambers têm prioridade sobre os contextos ambientais.
  if (dimensionId === "minecraft:overworld" && isInTrialChambers(player, state)) return "trial_chambers";

  // Deep Dark e biomas de caverna têm prioridade sobre underwater.
  // Isso inclui as crevasses alagadas de minecraft:ice_caves (Bedrock 26.70).
  if (dimensionId === "minecraft:overworld" && inGroup(biomeId, "deep_dark")) {
    return withDayNight("overworld_deep_dark");
  }
  if (dimensionId === "minecraft:overworld" &&
      (inGroup(biomeId, "cave") || (!hasOpenSky(player) && !isPlayerInWater(player)))) {
    return withDayNight("overworld_cave");
  }

  if (isPlayerInWater(player)) return "underwater";

  /**
   * Vila: heurístico "morador por perto" sempre funcionou, mas perde vilas
   * sem moradores vivos/sequestrados. Com getGeneratedStructures somamos
   * a estrutura oficial via OR — o que existir primeiro basta.
   */
  const inVillageStructure = (getGeneratedStructuresAt(player, state) || []).includes("minecraft:village");
  if (inVillageStructure || hasNearbyType(player, "minecraft:villager", 40)) return villageSituationFor(player, state);
  // Prioridade 12 (floresta) checada antes das demais — prioridade 13 (biomas).
  // Um local só pertence a um bioma por vez, então isso não muda o resultado
  // hoje; formaliza a ordem pedida caso as listas de bioma mudem no futuro.
  for (const group of ["forest", "pale_garden", "cherry", "jungle", "snow", "savanna", "desert", "ocean", "mountain"]) {
    if (inGroup(biomeId, group)) return withDayNight(`overworld_${group}`);
  }
  return isDaytime() ? "overworld_day" : "overworld_night";
}

/** Remove um sufixo _day/_night final, se houver. */
function stripDayNight(situation) {
  return String(situation || "").replace(/_(day|night)$/, "");
}

/**
 * Só "combat_overworld_day"/"combat_overworld_night" têm variante dia/noite
 * no mapa; todas as outras trilhas de combate (bioma, vila, nether, end,
 * trial chambers, underwater) são únicas, sem sufixo. Por isso removemos o
 * sufixo do contexto ambiente antes de montar a chave, exceto no caso plano.
 */
/**
 * Categorias de combate SEM variante dia/noite (nether não tem sol, end não
 * tem sol, underwater e trial chambers nunca tiveram distinção dia/noite no
 * pack). Todo o resto (overworld genérico, cada bioma, vila) TEM variante
 * dia/noite — mesmo padrão já usado nas trilhas ambiente correspondentes.
 */
/**
 * Categorias SEM variante dia/noite (nether não tem sol, end não tem sol,
 * underwater e trial chambers nunca tiveram distinção dia/noite no pack).
 * Todo o resto (overworld genérico, cada bioma, vila) TEM variante dia/noite
 * — mesmo padrão já usado nas trilhas ambiente correspondentes. Compartilhado
 * entre combate e chase: as duas prioridades seguem exatamente a mesma regra
 * de quais contextos têm ou não a divisão dia/noite.
 */
const FLAT_CONTEXT_BASES = new Set([
  "nether_general", "nether_soulsand", "nether_basalt", "nether_crimson", "nether_warped",
  "end_general", "underwater", "trial_chambers"
]);

function combatSituationFor(player, state) {
  const ambient = resolveAmbientContext(player, state);
  const base = stripDayNight(ambient);
  const contextual = FLAT_CONTEXT_BASES.has(base) ? `combat_${base}` : `combat_${ambient}`;
  if (eventForSituation(contextual)) return contextual;

  // Enquanto não houver uma faixa de combate por bioma da vila, mantém a
  // faixa atual combat_village_day/night em vez de cair em combat genérico.
  const genericVillage = genericVillageSituation(ambient);
  if (genericVillage) {
    const villageCombat = `combat_${genericVillage}`;
    if (eventForSituation(villageCombat)) return villageCombat;
  }
  return "combat";
}

/**
 * Chase agora também tem variante dia/noite por bioma/vila/overworld
 * genérico — mesma regra de FLAT_CONTEXT_BASES usada em combate. Cada
 * situação de chase de bioma/vila/overworld usa exatamente UMA faixa (não
 * duas em rodízio): chase1.ogg é a faixa fixa de todas as situações "_day",
 * chase2.ogg a de todas as "_night" — funciona como mnemônico (o jogador
 * aprende a reconhecer "essa música = estou sendo perseguido de dia/de
 * noite", independente do bioma). trial_chambers continua achatado (não faz
 * parte do que foi pedido) e continua usando as duas faixas em rodízio,
 * como antes.
 */
function chaseSituationFor(player, state) {
  const ambient = resolveAmbientContext(player, state);
  const base = stripDayNight(ambient);
  const contextual = FLAT_CONTEXT_BASES.has(base) ? `chase_${base}` : `chase_${ambient}`;
  if (eventForSituation(contextual)) return contextual;

  // Mesmo comportamento do combate para as faixas atuais de perseguição.
  const genericVillage = genericVillageSituation(ambient);
  if (genericVillage) {
    const villageChase = `chase_${genericVillage}`;
    if (eventForSituation(villageChase)) return villageChase;
  }
  return "chase";
}

/**
 * BUG "chuva não detectada": a versão anterior só considerava clima quando
 * ambientBase era "overworld_forest" ou "overworld" — em selva, savana,
 * deserto, neve, montanha, cereja, pale garden e oceano a chuva NUNCA
 * trocava a música, chovendo ou não. Ampliado para qualquer bioma de céu
 * aberto no overworld. Cave, deep dark e vila ficam de fora (a vila tem
 * trilha própria dedicada; cave/deep dark são debaixo da terra e não
 * deveriam reagir à chuva de qualquer forma).
 */
const WEATHER_REACTIVE_BASES = new Set([
  "overworld", "overworld_forest", "overworld_jungle", "overworld_savanna",
  "overworld_snow", "overworld_cherry", "overworld_pale_garden",
  "overworld_desert", "overworld_ocean", "overworld_mountain"
]);

/**
 * Cascata de prioridades (pedido explícito, 1 = mais alta):
 *  1 Death Screen · 2 Ender Dragon/Warden/Wither · 3 Trial Chambers ·
 *  4 Combate · 5 Chase · 6 Buraco de ametista · 7 Caverna · 8 Estruturas ·
 *  9 Underwater · 10 Chuva/tempestade · 11 Vila · 12 Nascer/pôr do sol ·
 *  13 Floresta · 14 Biomas.
 *
 * Nascer/pôr do sol (12) é NOVO: fica acima de floresta e biomas (13/14),
 * abaixo de tudo o mais — inclusive vila (11), que continua vencendo mesmo
 * durante a janela de transição. Ver getTimeOfDayPhase() para os limiares
 * de tempo (mesmos do enum oficial TimeOfDay da Script API).
 *
 * DESVIO DELIBERADO E DOCUMENTADO: a prioridade 8 (Estruturas) é checada no
 * CÓDIGO antes da 7 (Caverna), mesmo a 7 sendo numericamente maior. Motivo:
 * Ancient City, Stronghold e Mineshaft são subterrâneos — o teste genérico de
 * caverna (sem céu aberto) bateria SEMPRE primeiro se checado antes, e a
 * prioridade 8 nunca seria alcançada para nenhuma estrutura debaixo da terra,
 * o oposto do pedido. Checar a estrutura específica antes do fallback
 * genérico de caverna é a única forma das duas convivirem como descrito: a 8
 * realmente aparece quando há uma estrutura reconhecida; a 7 continua sendo
 * o "resto" de tudo que é subterrâneo SEM estrutura — o papel natural de uma
 * prioridade mais genérica/baixa. Para estruturas de superfície (mansão,
 * outpost, templo etc.) isso não muda nada: caverna nunca bateria ali de
 * qualquer jeito.
 */
function detectSituation(player, state) {
  if (state.isDead) return "death_screen"; // Prioridade 1

  const dimensionId = player.dimension.id;
  const biomeId = getBiomeId(player, state);
  const location = player.location;

  // Prioridade 2: Ender Dragon, Warden, Wither
  if (dimensionId === "minecraft:the_end" && hasNearbyType(player, "minecraft:ender_dragon", 128)) return "end_boss";
  if (dimensionId === "minecraft:overworld" &&
      (inGroup(biomeId, "deep_dark") || location.y < 30 || state.currentSituation === "warden") &&
      hasNearbyType(player, "minecraft:warden", 48)) return "warden";
  if (hasNearbyType(player, "minecraft:wither", 64)) return "wither";

  // Prioridade 3: Trial Chambers
  if (dimensionId === "minecraft:overworld" && isInTrialChambers(player, state)) return "trial_chambers";

  // Prioridade 4: Combate
  if (isInCombat(state)) return combatSituationFor(player, state);

  // Prioridade 5: Chase
  if (isBeingChased(player, state)) return chaseSituationFor(player, state);

  // Prioridade 6: Buraco de ametista (feature de terreno — só existe no overworld)
  if (dimensionId === "minecraft:overworld" && isInAmethystGeode(player, state)) return "amethyst_geode";

  // Prioridade 8: Estruturas geradas — checada aqui, antes da 7 (ver comentário acima)
  const structureSituation = detectStructureFeature(player, state);
  if (structureSituation) return structureSituation;

  // Prioridade 7 (caverna, dentro de resolveAmbientContext), 9 (underwater),
  // 10 (clima), 11 (vila, dentro de resolveAmbientContext), 12 (floresta) e
  // 13 (biomas, ambos dentro de resolveAmbientContext) — nessa ordem.
  // Prioridade 7: Caverna — checada aqui, no nível principal, e ANTES de
  // Underwater (9). Antes desta correção, a caverna só existia dentro de
  // resolveAmbientContext(), chamada depois do teste de underwater aqui
  // embaixo — então uma caverna alagada (ex.: uma gruta subaquática) tocava
  // "underwater" em vez de "caverna", invertendo a prioridade pedida (7
  // deveria vencer 9). resolveAmbientContext() mantém sua própria cópia
  // dessa lógica porque combate e chase (prioridades 4 e 5, sempre acima de
  // 7) resolvem o contexto de bioma chamando-a diretamente, sem passar por
  // aqui — combat_overworld_cave/chase_overworld_cave continuam funcionando.
  if (dimensionId === "minecraft:overworld") {
    if (inGroup(biomeId, "deep_dark")) return withDayNight("overworld_deep_dark");
    // inGroup(cave) vale mesmo alagado (ex.: lush caves com poças d'água).
    // O fallback genérico por skylight (!hasOpenSky) exige NÃO estar na água:
    // água atenua luz solar como folhagem (~1 nível por bloco) — mergulho
    // profundo no oceano aberto (15+ blocos) pode zerar o skylight sem o
    // jogador estar perto de qualquer caverna, o que erroneamente venceria
    // "underwater" (9) com "caverna" (7) se não excluíssemos esse caso aqui.
    if (inGroup(biomeId, "cave") || (!hasOpenSky(player) && !isPlayerInWater(player))) return withDayNight("overworld_cave");
  }

  if (dimensionId === "minecraft:the_end") return "end_general";
  if (dimensionId === "minecraft:nether") return resolveAmbientContext(player, state);
  if (isPlayerInWater(player)) return "underwater"; // Prioridade 9
  try {
    if (player.getGameMode() === GameMode.Creative || player.getGameMode() === GameMode.Spectator) return "overworld_creative";
  } catch {
    // Game mode is unavailable in a few transition ticks.
  }
  const ambient = resolveAmbientContext(player, state);
  const ambientBase = stripDayNight(ambient);
  if (WEATHER_REACTIVE_BASES.has(ambientBase)) { // Prioridade 10
    if (overworldWeather === "Thunder") return "thunder";
    if (overworldWeather === "Rain") return "rain";
  }
  // Prioridade 12 (NOVA: nascer/pôr do sol) — acima de floresta (13) e
  // biomas (14), abaixo de tudo o mais, vila (11) inclusive. "ambient" já
  // foi resolvido por resolveAmbientContext(): se deu vila, ambientBase é
  // "village" e pulamos esta checagem (vila continua vencendo); qualquer
  // outro resultado (floresta, bioma, overworld genérico) pode ser
  // substituído por sunrise/sunset se a janela de tempo bater.
  if (dimensionId === "minecraft:overworld" && ambientBase !== "village") {
    const phase = getTimeOfDayPhase();
    if (phase === "sunrise") return "sunrise";
    if (phase === "sunset") return "sunset";
  }
  return ambient; // Vila (11), ou floresta (13) / biomas (14) via resolveAmbientContext
}

function isCombatSituation(situation) {
  return situation === "combat" || String(situation || "").startsWith("combat_");
}

function isChaseSituation(situation) {
  return situation === "chase" || String(situation || "").startsWith("chase_");
}

/**
 * Combate, chase, trial chambers e bosses (warden/wither/end_boss) trocam de
 * faixa instantaneamente. Tudo o mais não relacionado a combate (biomas,
 * vila, clima rain/thunder) respeita os 5s de permanência
 * (CONFIG.situationHoldCycles). A morte continua instantânea por fora deste
 * fluxo: startDeathMusic() força a troca diretamente no entityDie, sem
 * passar por holdCyclesFor.
 */
function isImmediateSituation(situation) {
  return isCombatSituation(situation) || isChaseSituation(situation) || ["trial_chambers", "end_boss", "warden", "wither"].includes(situation);
}

function holdCyclesFor(next, previous) {
  if (isImmediateSituation(next) || isImmediateSituation(previous)) return 0;
  return CONFIG.situationHoldCycles;
}

function transitionDurationFor(situation) {
  if (situation === "death_screen") return CONFIG.transitions.death;
  if (["warden", "wither", "end_boss"].includes(situation)) return CONFIG.transitions.boss;
  if (isChaseSituation(situation)) return CONFIG.transitions.chase;
  if (isCombatSituation(situation) || situation === "trial_chambers") return CONFIG.transitions.combat;
  if (["rain", "thunder", "sunrise", "sunset"].includes(situation)) return CONFIG.transitions.weather;
  if (String(situation || "").startsWith("structure_") || situation === "amethyst_geode") {
    return CONFIG.transitions.structure;
  }
  return CONFIG.transitions.ambient;
}

function updatePlayer(player) {
  const state = getState(player);
  if (!state.enabled || !isPlayerUsable(player)) return;
  const previous = state.currentSituation;
  const situation = detectSituation(player, state);
  const eventId = eventForSituation(situation);
  if (!eventId) return;

  state.situationCycles = situation === previous ? state.situationCycles + 1 : 0;
  state.currentSituation = situation;
  if (state.situationCycles >= holdCyclesFor(situation, previous)) {
    const immediate = isImmediateSituation(situation) || isImmediateSituation(previous);
    switchToEvent(player, eventId, `situation:${situation}`, {
      ...(immediate ? CONFIG.immediateSwitchOptions : {}),
      transitionSeconds: transitionDurationFor(situation)
    });
  }
}

function refreshPlayersImmediately() {
  system.run(() => {
    for (const player of world.getAllPlayers()) {
      try { updatePlayer(player); } catch { /* isolate players */ }
    }
  });
}

// ---------------------------------------------------------------------------
// Clima, combate e morte
// ---------------------------------------------------------------------------

try {
  world.afterEvents.weatherChange.subscribe((event) => {
    const dimension = String(event.dimension && event.dimension.id ? event.dimension.id : event.dimension || "");
    if (dimension !== "minecraft:overworld" && dimension !== "overworld") return;
    if (setOverworldWeather(event.newWeather)) refreshPlayersImmediately();
  });
} catch (error) {
  console.warn(`[DST] weatherChange indisponível: ${error}`);
}
system.runTimeout(() => { if (probeWeatherFromApi()) refreshPlayersImmediately(); }, 1);
system.runInterval(() => { if (probeWeatherFromApi()) refreshPlayersImmediately(); }, 100);

function isCombatDamage(damageSource) {
  const cause = damageSource && damageSource.cause;
  const text = String(cause || "");
  return ["entityAttack", "projectile", "entityExplosion", "thorns", "sonicBoom", "maceSmash"].includes(text) ||
    cause === EntityDamageCause.entityAttack ||
    cause === EntityDamageCause.projectile ||
    cause === EntityDamageCause.entityExplosion ||
    cause === EntityDamageCause.thorns ||
    cause === EntityDamageCause.sonicBoom ||
    cause === EntityDamageCause.maceSmash;
}

function registerCombatHit(player, damageSource) {
  const state = getState(player);
  if (state.isDead) return;
  const attackerId = damageSource && damageSource.damagingEntity ? damageSource.damagingEntity.id : "";
  const fingerprint = `${system.currentTick}:${String(damageSource && damageSource.cause)}:${attackerId}`;
  if (state.lastCombatHit === fingerprint) return; // duplicate delivery of the same event only
  state.lastCombatHit = fingerprint;
  state.combatUntilTick = system.currentTick + CONFIG.combatDurationTicks;
  state.situationCycles = 0;
  refreshPlayersImmediately();
}

world.afterEvents.entityHurt.subscribe((event) => {
  if (event.hurtEntity && event.hurtEntity.typeId === "minecraft:player" && isCombatDamage(event.damageSource)) {
    registerCombatHit(event.hurtEntity, event.damageSource);
  }
});

function startDeathMusic(player) {
  const state = getState(player);
  state.isDead = true;
  state.combatUntilTick = 0;
  state.currentSituation = "death_screen";
  state.currentEvent = null;
  switchToEvent(player, eventForSituation("death_screen"), "death", {
    force: true,
    allowWhileDead: true,
    delayTicks: CONFIG.immediateSwitchOptions.delayTicks,
    transitionSeconds: transitionDurationFor("death_screen")
  });
}

try {
  world.afterEvents.entityDie.subscribe((event) => {
    const dead = event.deadEntity;
    if (!dead || dead.typeId !== "minecraft:player") return;
    const playerId = dead.id;
    system.run(() => {
      for (const player of world.getAllPlayers()) if (player.id === playerId) startDeathMusic(player);
    });
    system.runTimeout(() => {
      for (const player of world.getAllPlayers()) {
        const state = getState(player);
        if (player.id === playerId && state.isDead &&
            (state.currentEvent !== eventForSituation("death_screen") || state.switching)) {
          startDeathMusic(player);
        }
      }
    }, 20);
  });
} catch (error) {
  console.warn(`[DST] entityDie indisponível: ${error}`);
}

world.afterEvents.playerSpawn.subscribe((event) => {
  const player = event.player;
  system.run(() => {
    const state = getState(player);
    state.isDead = false;
    state.combatUntilTick = 0;
    state.currentSituation = null;
    state.currentEvent = null;
    state.situationCycles = 0;
    cancelPendingSwitch(player, true);
    if (event.initialSpawn) {
      try { player.sendMessage("§6[Dynamic Soundtrack] §fv5.5 — use §e!music"); } catch { /* ignore */ }
    }
    system.runTimeout(() => updatePlayer(player), 5);
  });
});

world.afterEvents.playerLeave.subscribe((event) => playerStates.delete(event.playerId));

system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    try { updatePlayer(player); } catch { /* isolate players */ }
  }
}, CONFIG.checkIntervalTicks);

// ---------------------------------------------------------------------------
// Chat e menu
// ---------------------------------------------------------------------------

world.beforeEvents.chatSend.subscribe((event) => {
  const command = event.message.trim().toLowerCase();
  if (!command.startsWith("!music") && !command.startsWith("!dst")) return;
  event.cancel = true;
  const player = event.sender;
  system.run(() => {
    if (!isPlayerUsable(player)) return;
    const state = getState(player);
    if (command === "!music" || command === "!dst") return openMenu(player);
    if (command === "!music stop" || command === "!dst stop") {
      state.enabled = false;
      state.currentEvent = null;
      cancelPendingSwitch(player, true);
      player.sendMessage("§6[DST] §fPausado. §e!music start");
    } else if (command === "!music start" || command === "!dst start") {
      state.enabled = true;
      state.currentEvent = null;
      state.currentSituation = null;
      player.sendMessage("§6[DST] §fReativado.");
      updatePlayer(player);
    } else if (command === "!music next" || command === "!dst next") {
      forceReplay(player);
      player.sendMessage("§6[DST] §fReaplicando faixa da situação atual...");
    }
  });
});

function openMenu(player) {
  const state = getState(player);
  const form = new ActionFormData()
    .title("Dynamic Soundtrack")
    .body(`Status: ${state.enabled ? "§aAtivo" : "§cPausado"}\nSituação: §e${state.currentSituation || "—"}\nEvento: §7${state.currentEvent || "—"}\nClima OW: §b${overworldWeather}\nCombate: §c${isInCombat(state) ? `sim (${Math.max(0, state.combatUntilTick - system.currentTick)}t)` : "não"}`)
    .button(state.enabled ? "Pausar" : "Retomar")
    .button("Replay faixa atual")
    .button("Forçar: Dia")
    .button("Forçar: Nether")
    .button("Forçar: End")
    .button("Forçar: Combate")
    .button("Limpar combate")
    .button("Fechar");
  form.show(player).then((response) => {
    if (response.canceled || !isPlayerUsable(player)) return;
    const current = getState(player);
    switch (response.selection) {
      case 0:
        current.enabled = !current.enabled;
        if (current.enabled) { current.currentEvent = null; updatePlayer(player); }
        else { current.currentEvent = null; cancelPendingSwitch(player, true); }
        break;
      case 1: forceReplay(player); break;
      case 2: switchToEvent(player, CONFIG.situationToEvent.overworld_day, "menu", { force: true }); break;
      case 3: switchToEvent(player, CONFIG.situationToEvent.nether_general, "menu", { force: true }); break;
      case 4: switchToEvent(player, CONFIG.situationToEvent.end_general, "menu", { force: true }); break;
      case 5: registerCombatHit(player, { cause: "menu", damagingEntity: null }); break;
      case 6: current.combatUntilTick = 0; current.currentEvent = null; updatePlayer(player); break;
      default: break;
    }
  }).catch(() => {});
}

console.warn("[Dynamic Soundtrack] v5.5 — fade-out, silêncio e troca Bedrock 26.70.");

// lib/liveRooms.ts
// Limite de salas de DDS abertas ao mesmo tempo por organizador.
// Só contam as salas criadas em "Novo DDS": os DDS gerados pelo DDS Semanal
// (temas da semana e comunicados) têm telas próprias e não ocupam vaga.

export const MAX_LIVE_ROOMS = 5;

/** Filtro Prisma que exclui os DDS gerados pelo DDS Semanal (temas e comunicados). */
export function manualRoomsOnly(weeklyTablesReady: boolean) {
  return weeklyTablesReady ? { weeklyTheme: { is: null }, weeklyNotice: { is: null } } : {};
}

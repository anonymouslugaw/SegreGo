import { createCrewApi, type CrewApi } from "./crew";
import { crewMock } from "./crewMock";
import { createAdminApi, type AdminApi } from "./admin";
import { adminMock } from "./adminMock";

// The only door from UI code to the backend (ARCHITECTURE.md §11.3, RULES.md §8.6).
// crewApi and adminApi each pick the in-memory mock when VITE_USE_MOCKS=true.

export const isMockMode = import.meta.env.VITE_USE_MOCKS === "true";

export const crewApi: CrewApi = isMockMode ? crewMock : createCrewApi();
export const adminApi: AdminApi = isMockMode ? adminMock : createAdminApi();

export { photoPath, type CrewApi } from "./crew";
export { ApiError, isApiError, type ApiErrorKind } from "./errors";

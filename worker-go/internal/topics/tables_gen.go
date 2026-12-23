// Derived from the removed Python topics.py, deleted with Python on 2026-12-22;
// its generator script is gone too. Edit here and keep the tests honest.

package topics

// aliases is ALIASES; "" stands for Python's None (a contentless label, dropped).
var aliases = map[string]string{"tecnologia": "software", "tech": "software", "technology": "software", "ai-tech": "ai", "artificial-intelligence": "ai", "ia": "ai", "economia": "economy", "tech-economy": "economy", "economics": "economy", "finance": "markets", "negocios": "business", "empresas": "business", "finanzas": "markets", "mercados": "markets", "politica": "politics", "politica-economia": "politics", "politics-economy": "politics", "geopolitica": "world", "geopolitics": "world", "internacional": "world", "mundo": "world", "noticias": "", "news": "", "general": "", "other": "", "misc": "", "deportes": "sports", "futbol": "football", "f1": "formula-1", "salud": "health", "ciencia": "science", "seguridad": "security", "educacion": "education", "vivienda": "housing", "transporte": "transport", "guerra": "war", "cultura": "culture", "juegos": "gaming", "criptomonedas": "crypto", "energia": "energy", "clima": "climate", "liderazgo": "politics", "leadership": "politics", "soccer": "football", "eeuu": "us", "estados-unidos": "us", "usa": "us", "united-states": "us", "america": "us", "us-politics": "us", "eu": "europe", "european-union": "europe", "union-europea": "europe", "reino-unido": "uk", "united-kingdom": "uk", "britain": "uk", "gran-bretana": "uk", "brasil": "brazil", "espana": "spain", "cdmx": "mexico-city", "caba": "buenos-aires", "premier": "premier-league", "laliga": "la-liga", "boca": "boca-juniors", "river": "river-plate", "barca": "barcelona-fc", "fc-barcelona": "barcelona-fc", "real-madrid-cf": "real-madrid", "man-utd": "manchester-united", "man-city": "manchester-city", "pol-tica": "politics", "m-sica": "culture", "econom-a": "economy", "tecnolog-a": "software", "geo-politics": "world", "ia-art": "ai"}

// SeedVocabulary is SEED_VOCABULARY, in order.
var SeedVocabulary = []string{"ai", "software", "hardware", "security", "science", "space", "health", "climate", "energy", "business", "economy", "markets", "crypto", "politics", "world", "argentina", "us", "europe", "war", "sports", "formula-1", "football", "culture", "media", "gaming", "transport", "education", "law", "labour", "housing"}

// conceptWords is CONCEPT_WORDS.
var conceptWords = setOf([]string{"ai", "artificial", "business", "ciencia", "clima", "climate", "criptomonedas", "crypto", "cultura", "culture", "deportes", "economia", "economics", "economy", "educacion", "education", "empresas", "energia", "energy", "f1", "finance", "finanzas", "football", "futbol", "gaming", "general", "geopolitica", "geopolitics", "guerra", "hardware", "health", "housing", "ia", "intelligence", "internacional", "juegos", "labour", "law", "leadership", "liderazgo", "markets", "media", "mercados", "misc", "mundo", "negocios", "news", "noticias", "other", "politica", "politics", "salud", "science", "security", "seguridad", "soccer", "software", "space", "sports", "tech", "technology", "tecnologia", "transport", "transporte", "vivienda", "war", "world"})

const (
	maxTopics    = 6
	maxSlugWords = 3
)

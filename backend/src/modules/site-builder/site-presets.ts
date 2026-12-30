import { formatPhoneBfDisplay, normalizePhoneBf } from '@/lib/yengapay-core';
import { SiteBlueprint, normalizeSiteSlug, parseSiteBlueprint } from './site-blueprint';

export type SectorId =
  | 'boutique'
  | 'cosmetique'
  | 'restaurant'
  | 'services'
  | 'clinique'
  | 'education'
  | 'artisanat'
  | 'immobilier'
  | 'transport'
  | 'association';

export const SECTOR_CATALOG: Array<{ id: SectorId; label: string; shortLabel: string; emoji: string; description: string; examplePrompt: string }> = [
  {
    id: 'boutique',
    label: 'Boutique & mode',
    shortLabel: 'Boutique',
    emoji: '🛍️',
    description: 'Catalogue produits, panier, Mobile Money, WhatsApp et livraison par commune.',
    examplePrompt: 'Crée le site de ma boutique de vêtements et accessoires à Ouagadougou. Livraison à domicile, paiement Orange Money, Moov Money et Wave.',
  },
  {
    id: 'cosmetique',
    label: 'Karité & cosmétiques',
    shortLabel: 'Cosmétiques',
    emoji: '🧴',
    description: 'Beurre de karité, soins naturels et cosmétiques burkinabè en ligne.',
    examplePrompt: 'Une boutique en ligne de beurre de karité pur et soins naturels à Bobo-Dioulasso, paiement Mobile Money et WhatsApp.',
  },
  {
    id: 'restaurant',
    label: 'Restaurant & maquis',
    shortLabel: 'Restaurant',
    emoji: '🍲',
    description: 'Menu avec prix en FCFA, panier de commande, livraison quartier et WhatsApp.',
    examplePrompt: 'Site pour un restaurant à Ouagadougou (riz sauce, poulet braisé, attiéké), livraison dans les communes et paiement Mobile Money.',
  },
  {
    id: 'services',
    label: 'Entreprise & services',
    shortLabel: 'Services',
    emoji: '💼',
    description: 'Prestations, forfaits tarifaires, demandes de devis et prise de contact.',
    examplePrompt: 'Site professionnel pour mon agence de services aux entreprises à Ouagadougou avec demandes de devis.',
  },
  {
    id: 'clinique',
    label: 'Clinique & santé',
    shortLabel: 'Clinique',
    emoji: '🩺',
    description: 'Rendez-vous en ligne, horaires, spécialités, localisation et contacts d’urgence.',
    examplePrompt: 'Site pour un cabinet médical et dentaire à Ouagadougou avec prise de rendez-vous en ligne.',
  },
  {
    id: 'education',
    label: 'École & formation',
    shortLabel: 'Formation',
    emoji: '🎓',
    description: 'Formations, frais d’inscription payables en Mobile Money et pré-inscription.',
    examplePrompt: 'Site pour un centre de formation professionnelle à Ouagadougou : informatique, secrétariat, infographie, paiement des frais via Mobile Money.',
  },
  {
    id: 'artisanat',
    label: 'Artisanat & création',
    shortLabel: 'Artisanat',
    emoji: '🧵',
    description: 'Faso Dan Fani, cuir, poterie et créations locales avec identité culturelle forte.',
    examplePrompt: 'Boutique d’artisanat burkinabè : pagnes Faso Dan Fani, sacs en cuir et paniers tressés, expédition dans tout le Burkina Faso.',
  },
  {
    id: 'immobilier',
    label: 'Immobilier & foncier',
    shortLabel: 'Immobilier',
    emoji: '🏠',
    description: 'Biens disponibles, visites sur rendez-vous et demandes de dossiers.',
    examplePrompt: 'Agence immobilière à Ouagadougou : location d’appartements et vente de parcelles, prise de rendez-vous pour les visites.',
  },
  {
    id: 'transport',
    label: 'Transport & livraison',
    shortLabel: 'Livraison',
    emoji: '🛵',
    description: 'Courses express, forfaits livraison et demande de devis transport.',
    examplePrompt: 'Service de livraison rapide par moto à Ouagadougou : courses, colis, plis urgents, réservation en ligne et WhatsApp.',
  },
  {
    id: 'association',
    label: 'Association & ONG',
    shortLabel: 'Association',
    emoji: '🤝',
    description: 'Projets, missions, cotisations et dons en Mobile Money, adhésion en ligne.',
    examplePrompt: 'Site pour une association burkinabè d’aide aux jeunes : présentation des actions, dons et cotisations par Mobile Money, adhésion.',
  },
];

export interface Palette {
  primary: string;
  secondary: string;
  accent: string;
  bg: string;
  surface: string;
  text: string;
  muted: string;
}

export const PALETTES: Record<string, Palette> = {
  forest_clay: { primary: '#0F766E', secondary: '#115E59', accent: '#D97706', bg: '#FAF8F4', surface: '#FFFFFF', text: '#142B2A', muted: '#5D6D6C' },
  indigo_gold: { primary: '#1E3A8A', secondary: '#172554', accent: '#D97706', bg: '#F7F8FC', surface: '#FFFFFF', text: '#162038', muted: '#5B6478' },
  shea_cocoa: { primary: '#7C4A2D', secondary: '#5C3520', accent: '#C88A2E', bg: '#FBF7F2', surface: '#FFFFFF', text: '#2D2018', muted: '#75675D' },
  emerald_saffron: { primary: '#15803D', secondary: '#166534', accent: '#EA580C', bg: '#F7FAF6', surface: '#FFFFFF', text: '#152B1D', muted: '#5B6E61' },
  crimson_warm: { primary: '#B91C1C', secondary: '#7F1D1D', accent: '#D97706', bg: '#FDF8F6', surface: '#FFFFFF', text: '#2E1A18', muted: '#756461' },
  royal_plum: { primary: '#6D28D9', secondary: '#4C1D95', accent: '#D97706', bg: '#FAF8FD', surface: '#FFFFFF', text: '#241B3A', muted: '#655E75' },
  ocean_blue: { primary: '#0369A1', secondary: '#075985', accent: '#F59E0B', bg: '#F5F9FC', surface: '#FFFFFF', text: '#142B3D', muted: '#5A6C7C' },
  charcoal_saffron: { primary: '#1F2937', secondary: '#111827', accent: '#D97706', bg: '#F8F8F7', surface: '#FFFFFF', text: '#1B1F24', muted: '#606670' },
};

const u = (id: string, w = 900) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

const IMG = {
  fashion1: u('photo-1539109136881-3be0616acf4b'),
  fashion2: u('photo-1445205170230-053b83016050'),
  fashion3: u('photo-1529139574466-a303027c1d8b'),
  fashion4: u('photo-1490481651871-ab68de25d43d'),
  food1: u('photo-1504674900247-0877df9cc836'),
  food2: u('photo-1517248135467-4c7edcad34c4'),
  food3: u('photo-1555396273-367ea4eb4db5'),
  food4: u('photo-1544025162-d76694265947'),
  beauty1: u('photo-1596462502278-27bfdc403348'),
  beauty2: u('photo-1571781926291-c477ebfd024b'),
  beauty3: u('photo-1608248543803-ba4f8c70ae0b'),
  beauty4: u('photo-1608571423902-eed4a5ad8108'),
  clinic1: u('photo-1519494026892-80bbd2d6fd0d'),
  clinic2: u('photo-1576091160399-112ba8d25d1d'),
  edu1: u('photo-1523240795612-9a054b0db644'),
  estate1: u('photo-1560518883-ce09059eeffa'),
  estate2: u('photo-1560448204-e02f11c3d0e2'),
  logistics1: u('photo-1586528116311-ad8dd3c8310d'),
  charity1: u('photo-1593113598332-cd288d649433'),
  charity2: u('photo-1532629345422-7515f3d16bb6'),
  business1: u('photo-1454165804606-c3d57bc86b40'),
  business2: u('photo-1486406146926-c627a92ad1ab'),
  craft1: u('photo-1606722590583-6951b5ea92ad'),
  craft2: u('photo-1605518216938-7c31b7b14ad0'),
  craft3: u('photo-1544967082-d9d25d867d66'),
  craft4: u('photo-1526170375885-4d8ecf77b99f'),
};

interface SectorPresetConfig {
  sector: SectorId;
  palette: keyof typeof PALETTES;
  fontStyle: 'sans' | 'serif' | 'modern';
  stylePreset: 'modern' | 'elegant' | 'bold' | 'warm' | 'clean';
  defaultBrand: string;
  tagline: string;
  badge: string;
  heroTitle: string;
  heroSubtitle: string;
  heroImage: string;
  primaryCta: string;
  secondaryCta: string;
  highlights: string[];
  trust: string[];
  mainKind: 'products' | 'services' | 'pricing';
  mainTitle: string;
  mainSubtitle: string;
  pageSlug: string;
  pageNav: string;
  items: Array<{ name: string; desc: string; price: number; category?: string; unit?: string; duration?: string; badge?: string; image: string; oldPrice?: number }>;
  features: Array<{ title: string; description: string; icon: string }>;
  testimonials: Array<{ name: string; city: string; quote: string; rating: number }>;
  faqs: Array<{ question: string; answer: string }>;
  bookingServices: string[];
  stats: Array<{ value: string; label: string }>;
  keywords: string[];
  deliveryZones?: Array<{ label: string; feeXof: number }>;
}

const PRESETS: Record<SectorId, SectorPresetConfig> = {
  boutique: {
    sector: 'boutique', palette: 'forest_clay', fontStyle: 'modern', stylePreset: 'modern',
    defaultBrand: 'Faso Élégance Boutique', tagline: 'Mode locale & essentiels du quotidien à Ouagadougou',
    badge: 'Nouvelle collection disponible à Ouagadougou',
    heroTitle: 'Le style qui vous ressemble, livré chez vous.',
    heroSubtitle: 'Découvrez notre sélection de pagnes, tenues tendance et accessoires choisis avec soin. Commandez en ligne et payez en toute simplicité avec Orange Money, Moov Money ou Wave.',
    heroImage: IMG.fashion1, primaryCta: 'Voir la boutique', secondaryCta: 'Commander sur WhatsApp',
    highlights: ['Paiement Mobile Money sécurisé', 'Livraison dans tout Ouagadougou', 'Retrait en boutique possible'],
    trust: ['Orange Money', 'Moov Money', 'Wave', 'Paiement à la livraison', 'Commande WhatsApp'],
    mainKind: 'products', mainTitle: 'Nos articles populaires', mainSubtitle: 'Prix en FCFA, qualité vérifiée et envoi rapide.',
    pageSlug: 'boutique', pageNav: 'Boutique',
    items: [
      { name: 'Pagne Faso Dan Fani grand modèle', desc: 'Coton tissé local, motifs authentiques du Burkina Faso.', price: 15000, oldPrice: 18000, category: 'Textiles', image: IMG.craft3, badge: 'Best-seller' },
      { name: 'Ensemble boubou coton moderne', desc: 'Coupe soignée, finitions propres, plusieurs coloris.', price: 25000, category: 'Mode', image: IMG.fashion3, badge: 'Nouveau' },
      { name: 'Sac à main cuir artisanal', desc: 'Cuir travaillé à la main, doublure intérieure solide.', price: 18500, category: 'Accessoires', image: IMG.fashion2 },
      { name: 'Robe wax légère', desc: 'Tissu wax coloré, coupe fluide adaptée au climat.', price: 14000, category: 'Mode', image: IMG.fashion1 },
      { name: 'Chemise homme casual coton', desc: 'Confortable au quotidien, coupe droite moderne.', price: 11500, category: 'Homme', image: IMG.fashion4 },
      { name: 'Foulard & châle brodé', desc: 'Accessoire finition main, idéal pour offrir.', price: 6500, category: 'Accessoires', image: IMG.craft2 },
    ],
    features: [
      { title: 'Paiement sans stress', description: 'Orange Money, Moov Money, Wave ou espèces à la livraison.', icon: 'payment' },
      { title: 'Livraison par quartier', description: 'Frais calculés selon votre commune : Ouagadougou et environs.', icon: 'delivery' },
      { title: 'Article vérifié avant envoi', description: 'Photos réelles et contrôle qualité avant chaque expédition.', icon: 'shield' },
      { title: 'Vendeur joignable sur WhatsApp', description: 'Une question sur une taille ? Réponse rapide par message.', icon: 'chat' },
    ],
    testimonials: [
      { name: 'Aïssata O.', city: 'Ouagadougou', quote: 'Commande reçue le jour même à Dapoya, le pagne est exactement comme sur la photo.', rating: 5 },
      { name: 'Issa K.', city: 'Koudougou', quote: 'J’ai payé par Mobile Money depuis Koudougou, très simple et sérieux.', rating: 5 },
      { name: 'Mariam C.', city: 'Ouagadougou', quote: 'Très bon accueil sur WhatsApp et qualité du tissu au rendez-vous.', rating: 5 },
    ],
    faqs: [
      { question: 'Quels moyens de paiement acceptez-vous ?', answer: 'Orange Money, Moov Money, Wave et autres moyens disponibles sur notre page de paiement YengaPay. Le paiement à la livraison est aussi possible sur Ouagadougou.' },
      { question: 'Combien coûte la livraison ?', answer: 'Les frais dépendent de votre commune ou quartier. Le tarif exact s’affiche automatiquement dans votre panier avant de confirmer.' },
      { question: 'Puis-je commander depuis une autre ville du Burkina Faso ?', answer: 'Oui, choisissez la livraison ou écrivez-nous sur WhatsApp pour organiser l’envoi par transporteur vers votre ville.' },
      { question: 'Comment suivre ma commande ?', answer: 'Après validation, vous recevez une référence de commande et un lien de suivi. Vous pouvez aussi nous écrire directement sur WhatsApp.' },
    ],
    bookingServices: ['Commande spéciale / tailleur', 'Réservation d’un article'],
    stats: [{ value: '+500', label: 'Commandes livrées' }, { value: '24–48h', label: 'Délai de livraison' }, { value: '100%', label: 'Paiement à la livraison possible' }],
    keywords: ['boutique', 'mode', 'vêtement', 'vetement', 'pagne', 'robe', 'sac', 'chaussure', 'habit'],
    deliveryZones: [
      { label: 'Centre-ville / Ouaga 2000', feeXof: 1000 },
      { label: 'Patte d’Oie / Dapoya / Koulouba', feeXof: 1000 },
      { label: 'Pissy / Gounghin / Tampouy', feeXof: 1500 },
      { label: 'Autres communes d’Ouagadougou', feeXof: 1500 },
    ],
  },
  cosmetique: {
    sector: 'cosmetique', palette: 'shea_cocoa', fontStyle: 'serif', stylePreset: 'warm',
    defaultBrand: 'Karité d’Or Naturel', tagline: 'Cosmétiques naturels du Burkina Faso, purs et nourrissants',
    badge: 'Beurre de karité pur du Burkina Faso',
    heroTitle: 'La richesse naturelle du karité pour votre peau.',
    heroSubtitle: 'Beurre de karité pur, huiles végétales et soins artisanaux préparés avec des ingrédients naturels. Livraison à domicile et paiement Mobile Money.',
    heroImage: IMG.beauty4, primaryCta: 'Découvrir nos soins', secondaryCta: 'Parler à une conseillère',
    highlights: ['Ingrédients naturels', 'Production locale soignée', 'Livraison Ouaga & Bobo'],
    trust: ['Orange Money', 'Moov Money', 'Wave', 'Produits naturels', 'Livraison rapide'],
    mainKind: 'products', mainTitle: 'Nos soins naturels', mainSubtitle: 'Formules douces, fabriquées localement.',
    pageSlug: 'soins', pageNav: 'Nos soins',
    items: [
      { name: 'Beurre de karité pur — 250 g', desc: 'Karité non raffiné, texture onctueuse, sans ajout parfumé.', price: 3500, category: 'Karité', image: IMG.beauty4, badge: 'Pur & naturel' },
      { name: 'Beurre de karité parfumé — 200 g', desc: 'Karité fouetté, doux et facile à appliquer.', price: 4500, category: 'Karité', image: IMG.beauty3 },
      { name: 'Savon noir africain naturel', desc: 'Nettoie en douceur le visage et le corps.', price: 2000, category: 'Hygiène', image: IMG.beauty1 },
      { name: 'Huile de baobab — 100 ml', desc: 'Huile précieuse nourrissante pour peau et cheveux.', price: 6000, category: 'Huiles', image: IMG.beauty2 },
      { name: 'Coffret découverte karité', desc: 'Trois soins essentiels réunis dans un coffret cadeau.', price: 12500, oldPrice: 14000, category: 'Coffrets', image: IMG.beauty1, badge: 'Idée cadeau' },
      { name: 'Baume lèvres au karité', desc: 'Protection et réparation des lèvres sèches.', price: 1500, category: 'Lèvres', image: IMG.beauty3 },
    ],
    features: [
      { title: 'Source locale contrôlée', description: 'Karité sélectionné auprès de coopératives locales.', icon: 'leaf' },
      { title: 'Conseils personnalisés', description: 'Dites-nous votre type de peau sur WhatsApp.', icon: 'chat' },
      { title: 'Paiement Mobile Money', description: 'Orange, Moov, Wave en quelques secondes.', icon: 'payment' },
      { title: 'Emballage soigné', description: 'Protégé contre la chaleur pendant la livraison.', icon: 'shield' },
    ],
    testimonials: [
      { name: 'Fatimata S.', city: 'Ouagadougou', quote: 'Le karité est très pur et fond facilement sur la peau. Livraison rapide.', rating: 5 },
      { name: 'Nadia T.', city: 'Bobo-Dioulasso', quote: 'Enfin du beurre de karité non coupé ! Je recommande le coffret.', rating: 5 },
      { name: 'Clarisse B.', city: 'Ouagadougou', quote: 'Très bonne odeur naturelle et l’huile de baobab nourrit bien mes cheveux.', rating: 5 },
    ],
    faqs: [
      { question: 'Votre karité est-il 100% pur ?', answer: 'Oui, notre beurre de karité pur est non raffiné et sans mélange d’huile minérale.' },
      { question: 'Comment payer ma commande ?', answer: 'Choisissez Mobile Money (Orange, Moov, Wave via YengaPay), WhatsApp ou le paiement à la livraison si disponible.' },
      { question: 'Livrez-vous hors de Ouagadougou ?', answer: 'Oui, nous expédions via transporteurs inter-urbains ou services de livraison selon votre ville.' },
    ],
    bookingServices: ['Diagnostic beauté rapide', 'Commande personnalisée en gros'],
    stats: [{ value: '100%', label: 'Ingrédients naturels' }, { value: '+40', label: 'Coopératives partenaires' }, { value: '24h', label: 'Livraison Ouaga' }],
    keywords: ['karité', 'karite', 'beurre', 'cosmétique', 'cosmetique', 'savon', 'soin', 'crème', 'creme', 'beauté', 'beaute'],
  },
  restaurant: {
    sector: 'restaurant', palette: 'crimson_warm', fontStyle: 'serif', stylePreset: 'warm',
    defaultBrand: 'Le Maquis du Faso', tagline: 'Cuisine burkinabè généreuse, préparée minute',
    badge: 'Ouvert du lundi au dimanche · Sur place & livraison',
    heroTitle: 'Le goût authentique de la cuisine du Faso.',
    heroSubtitle: 'Plats du jour, grillades et jus naturels préparés avec des produits frais du marché. Commandez en quelques secondes avec Mobile Money ou sur WhatsApp.',
    heroImage: IMG.food3, primaryCta: 'Commander maintenant', secondaryCta: 'Réserver une table',
    highlights: ['Cuisine du jour fraîche', 'Livraison chaude quartier', 'Orange, Moov & Wave'],
    trust: ['Orange Money', 'Moov Money', 'Wave', 'Livraison rapide', 'Commande WhatsApp'],
    mainKind: 'products', mainTitle: 'La carte & plats du jour', mainSubtitle: 'Commandez par portions — prix en FCFA.',
    pageSlug: 'menu', pageNav: 'La carte',
    items: [
      { name: 'Riz sauce tomate + viande', desc: 'Riz parfumé accompagné de sauce maison et viande tendre.', price: 2000, category: 'Plats locaux', image: IMG.food1, badge: 'Plat du jour' },
      { name: 'Poulet braisé + alloco', desc: 'Poulet mariné grillé au feu de bois, bananes plantain frites.', price: 5000, category: 'Grillades', image: IMG.food4, badge: 'Populaire' },
      { name: 'Attiéké poisson braisé', desc: 'Semoule de manioc fine, poisson grillé et crudités.', price: 3500, category: 'Plats locaux', image: IMG.food3 },
      { name: 'Tô de mil + sauce gombo', desc: 'Plat traditionnel complet avec légumes locaux.', price: 1500, category: 'Tradition', image: IMG.food1 },
      { name: 'Riz gras au poulet', desc: 'Riz cuisiné au bouillon riche avec morceaux de poulet.', price: 3000, category: 'Plats locaux', image: IMG.food3 },
      { name: 'Jus naturel bissap / gingembre (1 L)', desc: 'Boisson maison fraîche, bissap ou jus de gingembre.', price: 1500, category: 'Boissons', image: IMG.food2 },
    ],
    features: [
      { title: 'Produits du marché', description: 'Légumes, viandes et épices achetés chaque matin.', icon: 'leaf' },
      { title: 'Commande en 1 minute', description: 'Choisissez vos plats, payez en MoMo ou à la livraison.', icon: 'payment' },
      { title: 'Livraison quartier', description: 'Nos livreurs parcourent Ouagadougou rapidement.', icon: 'delivery' },
      { title: 'Traiteur événements', description: 'Baptêmes, mariages et réunions sur devis.', icon: 'chat' },
    ],
    testimonials: [
      { name: 'Abdoulaye N.', city: 'Ouagadougou', quote: 'Le poulet braisé est excellent et livré encore chaud à Pissy.', rating: 5 },
      { name: 'Solange D.', city: 'Ouagadougou', quote: 'Service rapide, portions généreuses, paiement Wave très pratique.', rating: 5 },
      { name: 'Jean-Marc T.', city: 'Ouagadougou', quote: 'Nous avons commandé pour une réunion de 25 personnes, tout était impeccable.', rating: 5 },
    ],
    faqs: [
      { question: 'Quels sont vos horaires ?', answer: 'Nous servons le déjeuner de 11h à 15h et le dîner de 18h à 22h30. Les commandes en ligne restent enregistrées à toute heure.' },
      { question: 'Comment se passe la livraison ?', answer: 'Choisissez votre quartier dans le panier : les frais s’affichent automatiquement. Payez en Mobile Money ou à la livraison.' },
      { question: 'Faites-vous le traiteur pour les cérémonies ?', answer: 'Oui, contactez-nous sur WhatsApp au moins 48h à l’avance pour un devis personnalisé.' },
    ],
    bookingServices: ['Réservation de table', 'Commande traiteur événement', 'Buffet réunion'],
    stats: [{ value: '+15', label: 'Plats préparés chaque jour' }, { value: '30 min', label: 'Livraison moyenne' }, { value: '7j/7', label: 'Ouvert tous les jours' }],
    keywords: ['restaurant', 'maquis', 'food', 'plat', 'manger', 'riz', 'grillade', 'poulet', 'menu', 'cuisine', 'traiteur'],
    deliveryZones: [
      { label: 'Quartier proche (< 3 km)', feeXof: 500 },
      { label: 'Ouagadougou centre / Pissy / Gounghin', feeXof: 1000 },
      { label: 'Ouaga 2000 / Dassasgho / Pôle universitaire', feeXof: 1500 },
    ],
  },
  services: {
    sector: 'services', palette: 'indigo_gold', fontStyle: 'modern', stylePreset: 'clean',
    defaultBrand: 'Sahel Consulting Services', tagline: 'Des solutions concrètes pour entreprises et entrepreneurs',
    badge: 'Partenaire de croissance des PME au Burkina Faso',
    heroTitle: 'Faites avancer votre entreprise avec un partenaire de confiance.',
    heroSubtitle: 'Conseil, gestion, formalisation et solutions digitales adaptées aux réalités des entreprises burkinabè. Demandez un devis clair en quelques minutes.',
    heroImage: IMG.business1, primaryCta: 'Découvrir nos prestations', secondaryCta: 'Demander un devis',
    highlights: ['Devis sous 24h', 'Équipe locale expérimentée', 'Paiement Mobile Money'],
    trust: ['Devis transparent', 'Facture officielle', 'Mobile Money', 'Accompagnement personnalisé'],
    mainKind: 'services', mainTitle: 'Nos prestations', mainSubtitle: 'Forfaits clairs, sans frais cachés.',
    pageSlug: 'services', pageNav: 'Prestations',
    items: [
      { name: 'Création d’entreprise (formalisation)', desc: 'Accompagnement complet pour immatriculer votre activité.', price: 75000, unit: 'forfait', image: IMG.business2 },
      { name: 'Comptabilité mensuelle PME', desc: 'Tenue comptable, états financiers et suivi des obligations.', price: 35000, unit: 'mois', image: IMG.business1 },
      { name: 'Audit & diagnostic de gestion', desc: 'Analyse de vos flux, stocks et organisation interne.', price: 150000, unit: 'mission', image: IMG.business2 },
      { name: 'Création d’identité visuelle', desc: 'Logo, charte graphique et gabarits réseaux sociaux.', price: 60000, unit: 'forfait', image: IMG.business1 },
      { name: 'Formation équipe commerciale', desc: 'Atelier pratique de vente et relation client.', price: 100000, unit: 'jour', image: IMG.business2 },
      { name: 'Consultation d’orientation (1h)', desc: 'Échange ciblé avec un consultant senior.', price: 15000, unit: 'séance', image: IMG.business1 },
    ],
    features: [
      { title: 'Approche pragmatique', description: 'Des solutions adaptées au tissu économique local.', icon: 'target' },
      { title: 'Délais respectés', description: 'Planning clair et points d’avancement réguliers.', icon: 'clock' },
      { title: 'Confidentialité totale', description: 'Vos données et documents restent protégés.', icon: 'shield' },
      { title: 'Suivi après livraison', description: 'Une équipe disponible pour répondre à vos questions.', icon: 'chat' },
    ],
    testimonials: [
      { name: 'Moussa B.', city: 'Ouagadougou', quote: 'Accompagnement sérieux pour la formalisation de notre société. Tout a été expliqué clairement.', rating: 5 },
      { name: 'Hélène Z.', city: 'Bobo-Dioulasso', quote: 'Leur suivi comptable nous a permis de reprendre le contrôle de notre trésorerie.', rating: 5 },
      { name: 'Rasmané S.', city: 'Ouagadougou', quote: 'Professionnels, ponctuels et à l’écoute des réalités d’une PME locale.', rating: 5 },
    ],
    faqs: [
      { question: 'Comment obtenir un devis ?', answer: 'Remplissez le formulaire de contact ou écrivez-nous sur WhatsApp en précisant votre besoin. Nous répondons généralement sous 24h ouvrées.' },
      { question: 'Comment se règlent les prestations ?', answer: 'Par Mobile Money (Orange, Moov, Wave via YengaPay), virement bancaire ou paiement convenu au forfait.' },
      { question: 'Intervenez-vous hors de Ouagadougou ?', answer: 'Oui, nous intervenons à Bobo-Dioulasso et dans les principales villes, en présentiel ou à distance.' },
    ],
    bookingServices: ['Consultation de découverte (30 min)', 'Audit de gestion', 'Formation en entreprise'],
    stats: [{ value: '+120', label: 'Entreprises accompagnées' }, { value: '24h', label: 'Délai de devis' }, { value: '98%', label: 'Clients satisfaits' }],
    keywords: ['agence', 'service', 'conseil', 'consulting', 'comptab', 'avocat', 'juridique', 'bureau', 'entreprise', 'devis'],
  },
  clinique: {
    sector: 'clinique', palette: 'ocean_blue', fontStyle: 'modern', stylePreset: 'clean',
    defaultBrand: 'Cabinet Santé du Sahel', tagline: 'Une équipe médicale à l’écoute de toute la famille',
    badge: 'Consultations sur rendez-vous · Urgences à l’accueil',
    heroTitle: 'Votre santé et celle de vos proches, entre de bonnes mains.',
    heroSubtitle: 'Médecine générale, soins dentaires et suivi familial dans un cadre propre et accueillant. Prenez rendez-vous en ligne en moins d’une minute.',
    heroImage: IMG.clinic2, primaryCta: 'Prendre rendez-vous', secondaryCta: 'Appeler le cabinet',
    highlights: ['Rendez-vous rapide', 'Équipe qualifiée', 'Cadre accueillant'],
    trust: ['Consultation générale', 'Soins dentaires', 'Suivi mère-enfant', 'Laboratoire partenaire'],
    mainKind: 'services', mainTitle: 'Nos consultations & soins', mainSubtitle: 'Tarifs indicatifs de consultation.',
    pageSlug: 'soins', pageNav: 'Consultations',
    items: [
      { name: 'Consultation médecine générale', desc: 'Examen complet et ordonnance par un médecin.', price: 5000, unit: 'consultation', duration: '30 min', image: IMG.clinic2 },
      { name: 'Consultation dentaire & détartrage', desc: 'Bilan bucco-dentaire et soins préventifs.', price: 15000, unit: 'séance', duration: '45 min', image: IMG.clinic1 },
      { name: 'Suivi grossesse / consultation prénatale', desc: 'Suivi médical régulier et conseils personnalisés.', price: 5000, unit: 'visite', duration: '30 min', image: IMG.clinic2 },
      { name: 'Soins infirmiers & pansements', desc: 'Soins de plaies, injections et surveillances.', price: 3000, unit: 'soin', duration: '20 min', image: IMG.clinic1 },
    ],
    features: [
      { title: 'Accueil sans longue attente', description: 'Le créneau choisi en ligne vous évite les files.', icon: 'clock' },
      { title: 'Dossier bien suivi', description: 'Historique de vos visites et prescriptions conservé avec soin.', icon: 'shield' },
      { title: 'Cadre moderne et hygiénique', description: 'Matériel entretenu et protocoles stricts d’hygiène.', icon: 'heart' },
      { title: 'Paiement facilité', description: 'Règlement sur place en Mobile Money ou espèces.', icon: 'payment' },
    ],
    testimonials: [
      { name: 'Mamounata K.', city: 'Ouagadougou', quote: 'Prise de rendez-vous simple et médecin très à l’écoute. Accueil professionnel.', rating: 5 },
      { name: 'Adama T.', city: 'Ouagadougou', quote: 'Cabinet propre, personnel ponctuel et explications claires du traitement.', rating: 5 },
      { name: 'Salimata R.', city: 'Ouagadougou', quote: 'Je fais suivre toute ma famille ici. Je recommande vivement.', rating: 5 },
    ],
    faqs: [
      { question: 'Comment prendre ou modifier un rendez-vous ?', answer: 'Utilisez le formulaire de rendez-vous sur ce site ou appelez-nous directement. Notre secrétariat confirme votre créneau par appel ou WhatsApp.' },
      { question: 'Que faut-il apporter à la consultation ?', answer: 'Votre pièce d’identité, vos ordonnances précédentes, résultats d’analyses et carnet de santé si disponible.' },
      { question: 'Acceptez-vous les assurances et mutuelles ?', answer: 'Contactez l’accueil sur WhatsApp pour vérifier la prise en charge de votre organisme.' },
    ],
    bookingServices: ['Médecine générale', 'Soins dentaires', 'Suivi prénatal', 'Soins infirmiers'],
    stats: [{ value: '+5', label: 'Spécialités & soins' }, { value: '6j/7', label: 'Consultations ouvertes' }, { value: '30 min', label: 'Créneaux réguliers' }],
    keywords: ['clinique', 'médical', 'medical', 'médecin', 'medecin', 'dentaire', 'dentiste', 'santé', 'sante', 'cabinet'],
  },
  education: {
    sector: 'education', palette: 'indigo_gold', fontStyle: 'modern', stylePreset: 'modern',
    defaultBrand: 'Institut Excellence du Faso', tagline: 'Des formations concrètes pour construire votre avenir',
    badge: 'Inscriptions ouvertes · Nouvelle session',
    heroTitle: 'Acquérez une compétence qui ouvre des portes.',
    heroSubtitle: 'Formations pratiques en informatique, secrétariat, gestion et métiers techniques à Ouagadougou. Pré-inscrivez-vous en ligne et réglez les frais par Mobile Money.',
    heroImage: IMG.edu1, primaryCta: 'Voir les formations', secondaryCta: 'Pré-inscription en ligne',
    highlights: ['Petits groupes', 'Certificat de formation', 'Paiement en plusieurs tranches'],
    trust: ['Formateurs praticiens', 'Attestation reconnue', 'Mobile Money', 'Horaires flexibles'],
    mainKind: 'products', mainTitle: 'Nos formations & frais d’inscription', mainSubtitle: 'Réglez la première tranche d’inscription en ligne par Mobile Money.',
    pageSlug: 'formations', pageNav: 'Formations',
    items: [
      { name: 'Formation Bureautique & Secrétariat — Inscription', desc: '1ère tranche d’inscription (Word, Excel, gestion de bureau).', price: 15000, category: 'Bureautique', image: IMG.edu1, badge: 'Session active' },
      { name: 'Formation Infographie & Design — Inscription', desc: '1ère tranche d’inscription (affiches, logos, réseaux sociaux).', price: 20000, category: 'Design', image: IMG.edu1 },
      { name: 'Formation Développement Web — Inscription', desc: '1ère tranche d’inscription (HTML, CSS, JavaScript, projets réels).', price: 25000, category: 'Informatique', image: IMG.edu1 },
      { name: 'Formation Comptabilité & Gestion — Inscription', desc: '1ère tranche d’inscription (bases comptables, fiscalité locale).', price: 20000, category: 'Gestion', image: IMG.business1 },
      { name: 'Atelier Smartphone & Marketing Digital — Pack', desc: 'Pack complet de 4 semaines, payable en Mobile Money.', price: 35000, category: 'Marketing', image: IMG.business2 },
    ],
    features: [
      { title: 'Apprentissage pratique', description: 'Travaux dirigés et projets concrets dès la première semaine.', icon: 'target' },
      { title: 'Horaires adaptés', description: 'Sessions matin, soir et week-end pour travailleurs et étudiants.', icon: 'clock' },
      { title: 'Paiement échelonné', description: 'Payez par tranches avec Mobile Money en toute simplicité.', icon: 'payment' },
      { title: 'Orientation professionnelle', description: 'Accompagnement vers les stages et premiers emplois.', icon: 'shield' },
    ],
    testimonials: [
      { name: 'Boubacar I.', city: 'Ouagadougou', quote: 'Après 6 mois à l’institut, j’ai décroché un poste de technicien support.', rating: 5 },
      { name: 'Mireille P.', city: 'Ouagadougou', quote: 'Formateurs disponibles et paiement par MoMo très pratique pour les mensualités.', rating: 5 },
      { name: 'Karim D.', city: 'Ouagadougou', quote: 'Cours du soir bien organisés, j’ai pu travailler en journée tout en étudiant.', rating: 5 },
    ],
    faqs: [
      { question: 'Quels documents fournir pour l’inscription ?', answer: 'Une copie de votre CNI, vos derniers diplômes ou relevés et deux photos d’identité. Pré-inscrivez-vous dès maintenant en ligne.' },
      { question: 'Peut-on payer les frais par Mobile Money ?', answer: 'Oui ! Choisissez votre formation et cliquez sur le bouton d’achat pour payer la 1ère tranche par Orange Money, Moov Money ou Wave.' },
      { question: 'Délivrez-vous un certificat ?', answer: 'Oui, un certificat de formation / attestation de fin de formation est remis aux apprenants ayant validé les évaluations.' },
    ],
    bookingServices: ['Visite de l’établissement', 'Entretien d’orientation'],
    stats: [{ value: '+800', label: 'Apprenants formés' }, { value: '20', label: 'Places max par classe' }, { value: '4', label: 'Sessions par an' }],
    keywords: ['école', 'ecole', 'formation', 'cours', 'lycée', 'lycee', 'université', 'universite', 'apprentissage', 'informatique', 'étudiant', 'etudiant'],
  },
  artisanat: {
    sector: 'artisanat', palette: 'shea_cocoa', fontStyle: 'serif', stylePreset: 'warm',
    defaultBrand: 'Mains du Faso Atelier', tagline: 'L’artisanat authentique du Burkina Faso, fait main',
    badge: 'Créations artisanales · Fait main au Burkina Faso',
    heroTitle: 'Des pièces uniques façonnées par nos artisans.',
    heroSubtitle: 'Faso Dan Fani, cuir ouvragé, poterie et tissage : découvrez le savoir-faire des artisans burkinabè. Achetez en ligne ou commandez une pièce sur mesure.',
    heroImage: IMG.craft3, primaryCta: 'Voir les créations', secondaryCta: 'Commande sur mesure',
    highlights: ['100% fait main', 'Commerce équitable', 'Envoi international'],
    trust: ['Faso Dan Fani authentique', 'Cuir naturel', 'Mobile Money', 'Expédition sécurisée'],
    mainKind: 'products', mainTitle: 'Pièces d’artisanat en stock', mainSubtitle: 'Chaque création est fabriquée à la main : de légères variations de motifs font son charme.',
    pageSlug: 'creations', pageNav: 'Créations',
    items: [
      { name: 'Pagne tissé Faso Dan Fani', desc: 'Tissé sur métier traditionnel à Koudougou / Ouagadougou.', price: 18000, category: 'Tissage', image: IMG.craft3, badge: 'Pièce signature' },
      { name: 'Vase & poterie décorative terre cuite', desc: 'Façonné à la main par les potières artisanes du Sahel.', price: 9000, category: 'Poterie', image: IMG.craft1 },
      { name: 'Panier tressé en paille de lô', desc: 'Fibre naturelle teinte végétale, très résistante.', price: 12000, category: 'Vannerie', image: IMG.craft2 },
      { name: 'Sac en cuir artisanal gravé', desc: 'Cuir de zébu tanné naturellement, coutures main.', price: 32000, category: 'Cuir', image: IMG.fashion2 },
      { name: 'Petit porte-monnaie cuir traditionnel', desc: 'Cadeau léger et pratique, cousu à la main.', price: 5000, category: 'Cuir', image: IMG.craft4 },
      { name: 'Service de table tissé (set de 6)', desc: 'Sets de table assortis motifs géométriques du Faso.', price: 22000, category: 'Maison', image: IMG.craft2 },
    ],
    features: [
      { title: 'Filière directe artisan', description: 'Les artisans sont rémunérés équitablement.', icon: 'heart' },
      { title: 'Sur mesure', description: 'Dimensions et motifs adaptés à votre projet d’ameublement.', icon: 'target' },
      { title: 'Envoi bien emballé', description: 'Protection renforcée pour les pièces fragiles.', icon: 'shield' },
      { title: 'Paiement Mobile Money', description: 'Orange, Moov, Wave simples et sécurisés.', icon: 'payment' },
    ],
    testimonials: [
      { name: 'Coopérative Wend-Panga', city: 'Koudougou', quote: 'Un travail magnifique de tissage, fidèle à nos traditions.', rating: 5 },
      { name: 'Sonia M.', city: 'Dakar / cliente diaspora', quote: 'Objets magnifiques reçus très bien emballés, exactement conformes.', rating: 5 },
      { name: 'Ibrahim S.', city: 'Ouagadougou', quote: 'Les sets Faso Dan Fani ont fait sensation lors de notre cérémonie.', rating: 5 },
    ],
    faqs: [
      { question: 'Les motifs sont-ils tous identiques ?', answer: 'Chaque pièce étant tissée ou modelée à la main, de légères nuances de teinte ou de motif existent et témoignent de l’authenticité du travail artisanal.' },
      { question: 'Pouvez-vous produire en grande quantité pour une entreprise ?', answer: 'Oui, cadeaux d’entreprise, uniformes et commandes groupées sont possibles après échange sur les délais.' },
      { question: 'Comment payer et recevoir ma commande ?', answer: 'Payez par Mobile Money via YengaPay. Nous livrons à Ouagadougou ou expédions via transporteur.' },
    ],
    bookingServices: ['Commande sur mesure textile', 'Devis cadeaux d’entreprise'],
    stats: [{ value: '+30', label: 'Artisans partenaires' }, { value: '100%', label: 'Fabrication locale' }, { value: '7–15j', label: 'Délai sur mesure' }],
    keywords: ['artisanat', 'artisan', 'faso dan fani', 'cuir', 'tissu', 'poterie', 'vannerie', 'création', 'creation'],
  },
  immobilier: {
    sector: 'immobilier', palette: 'charcoal_saffron', fontStyle: 'modern', stylePreset: 'elegant',
    defaultBrand: 'Immo Faso Prestige', tagline: 'Votre logement ou parcelle au cœur du Burkina Faso',
    badge: 'Biens vérifiés · Visites sur rendez-vous',
    heroTitle: 'Trouvez le bien immobilier qui correspond à votre projet.',
    heroSubtitle: 'Locations d’appartements, villas, locaux commerciaux et parcelles dans les meilleurs quartiers d’Ouagadougou. Demandez une visite en quelques clics.',
    heroImage: IMG.estate2, primaryCta: 'Voir nos biens', secondaryCta: 'Planifier une visite',
    highlights: ['Dossiers vérifiés', 'Accompagnement complet', 'Visites sans frais'],
    trust: ['Titres fonciers vérifiés', 'Transparence des frais', 'État des lieux', 'Conseil juridique'],
    mainKind: 'services', mainTitle: 'Biens disponibles & frais de dossier', mainSubtitle: 'Contactez-nous pour les conditions complètes de location ou d’acquisition.',
    pageSlug: 'biens', pageNav: 'Nos biens',
    items: [
      { name: 'Appartement 2 chambres — Ouaga 2000', desc: 'Salon spacieux, cuisine équipée, parking et gardien. Loyer mensuel.', price: 250000, unit: 'mois', image: IMG.estate2, badge: 'Disponible' },
      { name: 'Studio moderne meublé — Patte d’Oie', desc: 'Proche des commerces et axes principaux. Loyer mensuel.', price: 100000, unit: 'mois', image: IMG.estate2 },
      { name: 'Villa 4 chambres avec cour — Tampouy', desc: 'Grande cour, garage, quartier calme et sécurisé.', price: 400000, unit: 'mois', image: IMG.estate1 },
      { name: 'Local commercial — Gounghin', desc: 'Façade vitrée sur axe passant, idéal boutique ou bureau.', price: 350000, unit: 'mois', image: IMG.business2 },
    ],
    features: [
      { title: 'Biens visités par nos agents', description: 'Chaque annonce est contrôlée sur place avant publication.', icon: 'shield' },
      { title: 'Accompagnement juridique', description: 'Vérification foncière et contrats rédigés proprement.', icon: 'target' },
      { title: 'Visites à votre rythme', description: 'Choisissez votre créneau directement en ligne.', icon: 'clock' },
      { title: 'Négociation transparente', description: 'Pas de frais cachés de commission au client.', icon: 'payment' },
    ],
    testimonials: [
      { name: 'Jean-Baptiste O.', city: 'Ouagadougou', quote: 'Nous avons trouvé un appartement sain et bien situé en deux visites seulement.', rating: 5 },
      { name: 'Awa C.', city: 'Ouagadougou', quote: 'Sérieux et disponibles, tout le dossier locatif a été clair du début à la fin.', rating: 5 },
      { name: 'Seydou L.', city: 'Ouagadougou', quote: 'Bonne connaissance des quartiers d’Ouagadougou, conseils honnêtes.', rating: 5 },
    ],
    faqs: [
      { question: 'Y a-t-il des frais de visite ?', answer: 'Non, la prise de rendez-vous et la première visite sont gratuites.' },
      { question: 'Quels sont les frais d’agence en cas de location ?', answer: 'Les conditions de commission (généralement un pourcentage d’un mois de loyer) vous sont communiquées par écrit avant signature.' },
      { question: 'Comment planifier une visite ?', answer: 'Indiquez le bien qui vous intéresse et votre créneau préféré dans le formulaire de rendez-vous : un agent vous rappelle immédiatement.' },
    ],
    bookingServices: ['Visite appartement / villa', 'Visite local commercial', 'Étude de dossier location'],
    stats: [{ value: '+150', label: 'Biens référencés' }, { value: '6', label: 'Communes couvertes' }, { value: '48h', label: 'Mise en visite rapide' }],
    keywords: ['immobilier', 'appartement', 'villa', 'parcelle', 'terrain', 'location', 'maison', 'foncier', 'studio', 'logement'],
  },
  transport: {
    sector: 'transport', palette: 'emerald_saffron', fontStyle: 'modern', stylePreset: 'bold',
    defaultBrand: 'Express Livraison Faso', tagline: 'Vos courses et colis livrés rapidement dans Ouagadougou',
    badge: 'Livraison express en moto · 7 jours sur 7',
    heroTitle: 'Un colis urgent à envoyer ? On s’en occupe maintenant.',
    heroSubtitle: 'Courses personnelles, livraison de plis et marchandises, déménagement léger. Commandez votre course en ligne, payez en Mobile Money ou à la livraison.',
    heroImage: IMG.logistics1, primaryCta: 'Commander une course', secondaryCta: 'Commander sur WhatsApp',
    highlights: ['Intervention rapide', 'Suivi par téléphone', 'Tarifs fixes par zone'],
    trust: ['Orange Money', 'Moov Money', 'Wave', 'Paiement à la livraison'],
    mainKind: 'products', mainTitle: 'Forfaits de course en moto', mainSubtitle: 'Prix fixes selon la zone de livraison à Ouagadougou.',
    pageSlug: 'tarifs', pageNav: 'Tarifs',
    items: [
      { name: 'Course Express Zone Centre', desc: 'Plis, petits colis, documents dans le centre de Ouaga.', price: 1000, category: 'Petits colis', image: IMG.logistics1 },
      { name: 'Course Standard Toute Ouaga', desc: 'Collecte et livraison entre deux quartiers d’Ouagadougou.', price: 1500, category: 'Petits colis', image: IMG.logistics1, badge: 'Le plus demandé' },
      { name: 'Colis Moyen (courses, cartons légers)', desc: 'Courses alimentaires ou colis jusqu’à 15 kg.', price: 2500, category: 'Colis moyens', image: IMG.logistics1 },
      { name: 'Forfait 5 courses dans la journée', desc: 'Idéal commerçants et e-commerçants pour leurs livraisons clients.', price: 7500, oldPrice: 9000, category: 'Abonnements', image: IMG.logistics1, badge: 'Économie -17%' },
    ],
    features: [
      { title: 'Livreurs identifiés', description: 'Des motards sérieux, ponctuels et polis.', icon: 'shield' },
      { title: 'Appel avant livraison', description: 'Le livreur confirme votre adresse avant de partir.', icon: 'chat' },
      { title: 'Colis protégés', description: 'Manipulation soigneuse des colis sensibles.', icon: 'target' },
      { title: 'Paiement flexible', description: 'Mobile Money à l’avance ou espèces à la réception.', icon: 'payment' },
    ],
    testimonials: [
      { name: 'Boutique Tissu Chic', city: 'Ouagadougou', quote: 'Nous confions nos livraisons clients à Express Faso depuis 6 mois, zéro retard.', rating: 5 },
      { name: 'Drissa M.', city: 'Ouagadougou', quote: 'Commande WhatsApp facile et motard arrivé en 25 minutes à Gounghin.', rating: 5 },
      { name: 'Mariam S.', city: 'Ouagadougou', quote: 'Paiement Orange Money simple et reçu de course envoyé tout de suite.', rating: 5 },
    ],
    faqs: [
      { question: 'Quelle est la zone couverte ?', answer: 'Nous couvrons toutes les communes de Ouagadougou et les communes voisines (Koubri, Saaba, Ziniaré) sur devis.' },
      { question: 'Comment commander une course ?', answer: 'Ajoutez le forfait correspondant à votre panier et indiquez l’adresse de collecte et de livraison dans les notes. Nous vous appelons immédiatement pour confirmer.' },
      { question: 'Proposez-vous des abonnements pour les boutiques en ligne ?', answer: 'Oui ! Choisissez notre forfait 5 courses ou contactez-nous pour une tarification mensuelle adaptée à votre volume.' },
    ],
    bookingServices: ['Course programmée', 'Collecte récurrente boutique'],
    stats: [{ value: '+3 000', label: 'Courses effectuées' }, { value: '35 min', label: 'Délai moyen Ouaga' }, { value: '7j/7', label: 'Disponibilité' }],
    keywords: ['livraison', 'transport', 'colis', 'moto', 'course', 'logistique', 'coursier'],
    deliveryZones: [{ label: 'Frais de déplacement inclus dans le forfait', feeXof: 0 }],
  },
  association: {
    sector: 'association', palette: 'emerald_saffron', fontStyle: 'serif', stylePreset: 'warm',
    defaultBrand: 'Renaissance Jeunesse Faso', tagline: 'Ensemble, bâtissons des opportunités durables pour nos communautés',
    badge: 'Organisation locale à but non lucratif · Burkina Faso',
    heroTitle: 'Votre soutien change concrètement la vie d’une famille.',
    heroSubtitle: 'Éducation des enfants, autonomisation des femmes et actions communautaires au Burkina Faso. Soutenez un programme ou adhérez à notre mouvement par Mobile Money.',
    heroImage: IMG.charity1, primaryCta: 'Faire un don maintenant', secondaryCta: 'Nous rejoindre',
    highlights: ['Transparence financière', 'Actions de terrain locales', 'Dons simples par MoMo'],
    trust: ['Orange Money', 'Moov Money', 'Wave', 'Reçu de don', 'Transparence annuelle'],
    mainKind: 'pricing', mainTitle: 'Cotisations & dons de soutien', mainSubtitle: 'Choisissez une cotisation annuelle ou un don libre à partir du montant indiqué. Paiement Mobile Money sécurisé.',
    pageSlug: 'soutenir', pageNav: 'Soutenir',
    items: [
      { name: 'Cotisation de bienfaiteur', desc: 'Adhésion à l’association avec droit de vote aux assemblées.', price: 10000, unit: '/ an', image: IMG.charity2 },
      { name: 'Soutien scolarité d’un enfant', desc: 'Contribue à la fourniture scolaire et aux frais d’un élève.', price: 25000, unit: 'pack', image: IMG.edu1 },
      { name: 'Kit autonomie féminine', desc: 'Matériel de petite activité génératrice de revenus (AGR).', price: 50000, unit: 'pack', image: IMG.charity1 },
      { name: 'Don d’action communautaire', desc: 'Contribue à nos campagnes d’eau potable et de santé communautaire.', price: 5000, unit: 'dons', image: IMG.charity2 },
    ],
    features: [
      { title: 'Projets suivis sur le terrain', description: 'Des rapports de terrain clairs et photos des réalisations.', icon: 'target' },
      { title: 'Reçu de paiement', description: 'Chaque contribution Mobile Money donne lieu à un numéro de reçu.', icon: 'payment' },
      { title: 'Bénévoles bienvenus', description: 'Rejoignez nos équipes de terrain ou techniques.', icon: 'heart' },
      { title: 'Gestion citoyenne', description: 'Comptes présentés chaque année à l’assemblée générale.', icon: 'shield' },
    ],
    testimonials: [
      { name: 'Fondation Wakat', city: 'Ouagadougou', quote: 'Partenaire fiable, transparent et profondément engagé sur le terrain.', rating: 5 },
      { name: 'Coopérative Koom', city: 'Koudougou', quote: 'Les actions de formation ont apporté un vrai changement dans notre village.', rating: 5 },
      { name: 'Paul-Henri Z.', city: 'Diaspora', quote: 'Nos proches au pays envoient facilement ma cotisation annuelle par Mobile Money.', rating: 5 },
    ],
    faqs: [
      { question: 'Comment faire un don depuis le Burkina Faso ?', answer: 'Choisissez un pack de don et payez avec Orange Money, Moov Money ou Wave. Vous recevez immédiatement une référence et un numéro de reçu.' },
      { question: 'Comment suivre l’utilisation des fonds ?', answer: 'Nous publions régulièrement nos rapports d’activités et nos membres reçoivent les bilans financiers en assemblée générale.' },
      { question: 'Puis-je devenir bénévole sans payer de cotisation ?', answer: 'Oui, écrivez-nous via le formulaire de contact ou sur WhatsApp en précisant vos compétences et disponibilités.' },
    ],
    bookingServices: ['Adhésion à l’association', 'Engagement bénévole', 'Partenariat institutionnel'],
    stats: [{ value: '+1 200', label: 'Bénéficiaires touchés' }, { value: '12', label: 'Communes d’intervention' }, { value: '100%', label: 'Fonds tracés' }],
    keywords: ['association', 'ong', 'dons', 'don', 'charité', 'charite', 'église', 'eglise', 'mosquée', 'organisation', 'communauté', 'communaute', 'ong', 'culte'],
  },
};

export function detectSector(prompt: string): SectorId {
  const text = prompt.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  let best: { id: SectorId; score: number } = { id: 'boutique', score: 0 };
  for (const [id, preset] of Object.entries(PRESETS) as Array<[SectorId, SectorPresetConfig]>) {
    let score = 0;
    for (const kw of preset.keywords) {
      const normKw = kw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (text.includes(normKw)) score += normKw.length > 5 ? 3 : 2;
    }
    if (score > best.score) best = { id, score };
  }
  return best.id;
}

const CITY_NAMES = [
  'Ouagadougou', 'Bobo-Dioulasso', 'Koudougou', 'Banfora', 'Ouahigouya', 'Kaya', "Fada N'Gourma",
  'Dédougou', 'Tenkodogo', 'Houndé', 'Gaoua', 'Pô', 'Ziniaré', 'Manga', 'Réo', 'Tougan', 'Yako', 'Kombissiri',
];

export function extractPromptHints(prompt: string): {
  name?: string;
  phone?: string;
  whatsapp?: string;
  city?: string;
  palette?: Palette;
} {
  const hints: { name?: string; phone?: string; whatsapp?: string; city?: string; palette?: Palette } = {};
  const nameMatch =
    prompt.match(/(?:s['’]appelle|appelee|appelée|nommee|nommée|nom\s*[:=]\s*|name\s*[:=]\s*)\s*[«"']?([^«»"'\n,.;:]{2,50})[»"']?/i) ||
    prompt.match(/[«"“]([^«»"”\n]{2,50})[»"”]/);
  if (nameMatch?.[1]) hints.name = nameMatch[1].trim();

  const phoneMatches = prompt.match(/(?:\+?226[\s.-]*)?\d{2}(?:[\s.-]*\d{2}){3}/g) ?? [];
  if (phoneMatches[0]) {
    const norm = normalizePhoneBf(phoneMatches[0]);
    if (norm) {
      hints.phone = norm;
      hints.whatsapp = norm;
    }
  }

  for (const city of CITY_NAMES) {
    if (prompt.toLowerCase().includes(city.toLowerCase())) {
      hints.city = city;
      break;
    }
  }

  const lower = prompt.toLowerCase();
  if (/\b(bleu|indigo|marine)\b/.test(lower)) hints.palette = PALETTES.ocean_blue;
  else if (/\b(rouge|bordeaux|crimson)\b/.test(lower)) hints.palette = PALETTES.crimson_warm;
  else if (/\b(vert|emerald|foret|forêt)\b/.test(lower)) hints.palette = PALETTES.emerald_saffron;
  else if (/\b(marron|cacao|karite|karité|beige|terre)\b/.test(lower)) hints.palette = PALETTES.shea_cocoa;
  else if (/\b(violet|plum|pourpre)\b/.test(lower)) hints.palette = PALETTES.royal_plum;
  else if (/\b(noir|dark|sombre|charcoal)\b/.test(lower)) hints.palette = PALETTES.charcoal_saffron;
  else if (/\b(or|doré|dore|saffron|ambre)\b/.test(lower)) hints.palette = PALETTES.indigo_gold;

  return hints;
}

export function buildPresetBlueprint(sector: SectorId, prompt = '', customPaletteName?: string): SiteBlueprint {
  const cfg = PRESETS[sector] ?? PRESETS.boutique;
  const hints = extractPromptHints(prompt);
  const palette = (customPaletteName && PALETTES[customPaletteName]) || hints.palette || PALETTES[cfg.palette];
  const brandName = hints.name || cfg.defaultBrand;
  const city = hints.city || 'Ouagadougou';
  const rawPhone = hints.phone || '+22670000000';
  const phone = formatPhoneBfDisplay(rawPhone);
  const whatsapp = hints.whatsapp || rawPhone.replace(/\s+/g, '');

  const sectorLabelFr = SECTOR_CATALOG.find((s) => s.id === sector)?.label ?? 'Entreprise';

  const mainSection = (limit?: number): SiteSection => {
    const items = limit ? cfg.items.slice(0, limit) : cfg.items;
    if (cfg.mainKind === 'services') {
      return {
        type: 'services',
        id: 'catalogue',
        title: cfg.mainTitle,
        subtitle: cfg.mainSubtitle,
        items: items.map((it, i) => ({
          id: `item-${i + 1}`,
          name: it.name,
          description: it.desc,
          priceXof: it.price,
          unit: it.unit,
          duration: it.duration,
          imageUrl: it.image,
        })),
      };
    }
    if (cfg.mainKind === 'pricing') {
      return {
        type: 'pricing',
        id: 'soutenir',
        title: cfg.mainTitle,
        subtitle: cfg.mainSubtitle,
        plans: items.map((it, i) => ({
          id: `item-${i + 1}`,
          name: it.name,
          priceXof: it.price,
          period: it.unit,
          description: it.desc,
          features: ['Paiement Mobile Money (YengaPay)', 'Reçu de transaction', 'Soutien direct aux actions sur le terrain'],
          highlighted: i === 1,
          ctaLabel: sector === 'association' ? 'Contribuer en MoMo' : 'Choisir',
        })),
      };
    }
    return {
      type: 'products',
      id: 'catalogue',
      title: cfg.mainTitle,
      subtitle: cfg.mainSubtitle,
      items: items.map((it, i) => ({
        id: `item-${i + 1}`,
        name: it.name,
        description: it.desc,
        priceXof: it.price,
        oldPriceXof: it.oldPrice,
        category: it.category,
        imageUrl: it.image,
        badge: it.badge,
      })),
      enableCart: true,
    };
  };

  const bookingSection = (): SiteSection => ({
    type: 'booking',
    id: 'rendez-vous',
    title: sector === 'restaurant' ? 'Réserver une table ou commander pour un événement' : 'Prendre rendez-vous ou faire une demande',
    subtitle: 'Choisissez votre créneau : notre équipe confirme rapidement par téléphone ou WhatsApp.',
    services: cfg.bookingServices,
    slots: ['08:30', '10:00', '11:30', '14:00', '15:30', '17:00'],
    buttonLabel: sector === 'restaurant' ? 'Envoyer ma demande de réservation' : 'Envoyer ma demande de rendez-vous',
  });

  const raw = {
    schemaVersion: 1 as const,
    sector,
    locale: 'fr' as const,
    country: 'BF' as const,
    currency: 'XOF' as const,
    style: { preset: cfg.stylePreset, radius: cfg.stylePreset === 'bold' ? 'sharp' : cfg.stylePreset === 'clean' ? 'soft' : 'soft' },
    brand: {
      name: brandName,
      tagline: cfg.tagline,
      fontStyle: cfg.fontStyle === 'serif' ? 'serif' : cfg.fontStyle,
      palette,
    },
    contact: {
      phone,
      whatsapp,
      email: `contact@${normalizeSiteSlug(brandName).slice(0, 24)}.bf`,
      city,
      address: `${city}, Burkina Faso`,
      quartier: 'Centre-ville',
      hours: sector === 'clinique' ? 'Lundi – Samedi : 08h00 – 18h00' : 'Lundi – Samedi : 08h30 – 19h00 · Dimanche sur appel',
      facebook: '',
      instagram: '',
    },
    seo: {
      title: `${brandName} — ${sectorLabelFr} à ${city} | Burkina Faso`,
      description: `${brandName}, votre ${sectorLabelFr.toLowerCase()} à ${city}. ${cfg.tagline}. Paiement Mobile Money (Orange Money, Moov Money, Wave) et commande WhatsApp.`,
      keywords: [brandName, sectorLabelFr, city, 'Burkina Faso', 'Mobile Money', 'Orange Money', 'Moov Money'],
    },
    pages: [
      {
        slug: '',
        title: 'Accueil',
        navLabel: 'Accueil',
        sections: [
          {
            type: 'hero',
            variant: 'split',
            badge: cfg.badge,
            title: cfg.heroTitle,
            subtitle: cfg.heroSubtitle.replace(/Ouagadougou/g, city),
            primaryCta: { label: cfg.primaryCta, href: '#catalogue' },
            secondaryCta: { label: cfg.secondaryCta, href: sector === 'clinique' || sector === 'immobilier' ? '#rendez-vous' : 'whatsapp' },
            imageUrl: cfg.heroImage,
            highlights: cfg.highlights,
          },
          { type: 'trust', items: cfg.trust },
          mainSection(sector === 'association' ? undefined : 4),
          { type: 'features', title: `Pourquoi choisir ${brandName} ?`, subtitle: 'Un service pensé pour les habitudes et le quotidien de nos clients.', items: cfg.features },
          { type: 'testimonials', title: 'Ce que nos clients disent', subtitle: 'Confiance, sérieux et proximité.', items: cfg.testimonials },
          { type: 'faq', title: 'Questions fréquentes', items: cfg.faqs },
          { type: 'cta', title: `Prêt à passer commande auprès de ${brandName} ?`, subtitle: 'Payez facilement par Mobile Money ou écrivez-nous directement sur WhatsApp.', ctaLabel: 'Commander sur WhatsApp', ctaHref: 'whatsapp' },
          { type: 'contact', title: `Nous trouver à ${city}`, subtitle: 'Contactez-nous par téléphone, WhatsApp ou via le formulaire ci-dessous.', showForm: true },
        ],
      },
      {
        slug: cfg.pageSlug,
        title: cfg.pageNav,
        navLabel: cfg.pageNav,
        sections: [
          {
            type: 'hero',
            variant: 'banner',
            badge: cfg.badge,
            title: cfg.pageNav,
            subtitle: cfg.mainSubtitle,
            primaryCta: { label: 'Parler à un conseiller', href: 'whatsapp' },
            imageUrl: cfg.heroImage,
            highlights: [],
          },
          mainSection(),
          ...(sector === 'clinique' || sector === 'immobilier' || sector === 'education' || sector === 'restaurant' || sector === 'services' ? [bookingSection()] : [
            { type: 'features' as const, title: 'Nos engagements qualité', items: cfg.features.slice(0, 4) },
            bookingSection(),
          ]),
          { type: 'faq', title: 'Informations pratiques', items: cfg.faqs },
        ],
      },
      {
        slug: 'contact',
        title: 'Contact',
        navLabel: 'Contact',
        sections: [
          { type: 'stats', items: cfg.stats },
          bookingSection(),
          { type: 'contact', title: 'Contactez-nous', subtitle: `Notre équipe vous répond à ${city} du lundi au samedi.`, showForm: true },
        ],
      },
    ],
    payment: {
      provider: 'yengapay',
      currency: 'XOF',
      methods: ['orange_money', 'moov_money', 'wave', 'telecel_money', 'coris_money'],
      allowCod: sector !== 'education' && sector !== 'association',
      allowWhatsapp: true,
      pickupEnabled: true,
      deliveryEnabled: ['boutique', 'cosmetique', 'restaurant', 'artisanat', 'transport'].includes(sector),
      deliveryZones: cfg.deliveryZones ?? [
        { label: `${city} — Centre-ville`, feeXof: 1000 },
        { label: `${city} — Autres quartiers`, feeXof: 1500 },
        { label: 'Autre ville (envoi transporteur)', feeXof: 2500 },
      ],
    },
  };

  return parseSiteBlueprint(raw);
}

type SiteSection = SiteBlueprint['pages'][number]['sections'][number];

export function listSectors() {
  return SECTOR_CATALOG;
}

export function listPalettes() {
  return PALETTES;
}

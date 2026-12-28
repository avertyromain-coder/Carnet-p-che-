// Référentiels : espèces d'eau douce de France métropolitaine et techniques. Sans écrevisses.
// Statuts : I = pêche interdite, R = réglementation particulière, N = susceptible de provoquer des déséquilibres biologiques
export const STATUS_INFO = {
  I: 'Espèce protégée, pêche interdite. En cas de capture accidentelle : remise à l’eau immédiate, sans la sortir de l’eau si possible.',
  R: 'Réglementation particulière (interdiction locale, période, taille, quota ou protection des frayères). Vérifiez l’arrêté préfectoral avant toute pêche ; en cas de doute, remettez à l’eau.',
  N: 'Espèce susceptible de provoquer des déséquilibres biologiques : son introduction est interdite. Des règles propres à la remise à l’eau et au transport s’appliquent : vérifiez l’arrêté préfectoral.'
};
const NOTES = {
  'Saumon atlantique': 'Pêche interdite sur de nombreux bassins (Bretagne, Artois-Picardie, Seine-Normandie, Adour…).',
  'Anguille européenne': 'Espèce en danger : périodes très limitées, anguille argentée interdite, fermetures possibles.',
  'Silure': 'Depuis le décret du 8 juin 2026, classé « déséquilibres biologiques » dans les bassins Adour-Garonne et Loire-Bretagne.',
  'Poisson-chat': 'Ne pas transporter vivant ni réintroduire. La remise à l’eau peut être interdite localement.',
  'Perche soleil': 'Ne pas transporter vivante ni réintroduire. La remise à l’eau peut être interdite localement.'
};
// "Nom|statut|synonymes reconnus à la voix"
const FAM = {
  'Carnassiers': ['Brochet|R|brochets,broche,brocher', 'Brochet aquitain|R|', 'Sandre|R|cendre,cendres,sandres', 'Perche|R|perches,perche commune', 'Silure|R|silur,si lure,silures', 'Black-bass|R|black bass,blackbass,black basse,black base,blackbas,achigan', 'Aspe|R|', 'Grémille||gremille'],
  'Salmonidés et ombres': ['Truite fario|R|fario,truite fariau,truite', 'Truite arc-en-ciel|R|arc en ciel,truite arc,arc', 'Truite de mer|R|', 'Truite lacustre|R|truite de lac', 'Saumon atlantique|R|saumon', 'Ombre commun|R|ombre,ombres', 'Omble chevalier|R|omble', 'Saumon de fontaine|R|omble de fontaine', 'Cristivomer|R|', 'Corégone|R|coregone,fera,lavaret', 'Huchon|R|'],
  'Carpes et cyprinidés': ['Carpe commune|R|carpe,carpes', 'Carpe miroir|R|miroir', 'Carpe cuir|R|', 'Carpe koï|R|koi,carpe koi', 'Carpe amour|R|amour blanc,carpe herbivore', 'Carpe argentée||', 'Tanche||tanches,tenche', 'Carassin commun||carassin', 'Carassin argenté||', 'Brème commune||breme,bremes,brême', 'Brème bordelière||bordeliere', 'Gardon||gardons', 'Rotengle||rotangle', 'Ide mélanote|R|ide', 'Chevesne||chevaine,cheveine,chevenne,chevène', 'Vandoise|R|', 'Toxostome|R|', 'Hotu||hotu,hottu', 'Barbeau fluviatile|R|barbeau,barbo', 'Barbeau méridional|R|', 'Blageon|R|', 'Spirlin||', 'Ablette||ablettes,ablet', 'Goujon||goujons', 'Goujon asiatique|N|pseudorasbora', 'Vairon||vairons', 'Bouvière|R|bouviere', 'Able de Heckel|R|able', 'Apron du Rhône|I|apron'],
  'Migrateurs': ['Anguille européenne|R|anguille', 'Lamproie marine|R|lamproie', 'Lamproie fluviatile|R|', 'Lamproie de Planer|R|planer', 'Grande alose|R|alose', 'Alose feinte|R|', 'Esturgeon européen|I|esturgeon', 'Mulet porc||mulet', 'Flet||', 'Éperlan||eperlan'],
  'Petits poissons et autres': ['Perche soleil|N|perche-soleil,calicoba', 'Poisson-chat|N|poisson chat', 'Chabot|R|', 'Loche franche|R|loche', 'Loche d’étang|R|loche d etang', 'Loche de rivière|R|loche de riviere', 'Blennie fluviatile|R|blennie', 'Épinoche||epinoche', 'Épinochette||epinochette', 'Lotte de rivière|R|lote,lotte', 'Gambusie||', 'Gobie à taches noires||gobie', 'Gobie demi-lune||', 'Gobie de Kessler||', 'Umbre pygmée||umbre', 'Esturgeon d’élevage (plan d’eau)|R|']
};
export const SPECIES = Object.entries(FAM).flatMap(([family, list]) => list.map(s => {
  const [name, status, al] = s.split('|');
  return { name, family, status, note: NOTES[name] || '', aliases: al ? al.split(',') : [] };
}));

// "Nom|synonymes"
const TECH = {
  'Pêche aux leurres': ['Leurres souples|leurre souple,shad,au souple,gomme', 'Poissons nageurs|poisson nageur,nageur', 'Cuillère tournante|cuillere tournante,cuillere,tournante,mepps', 'Cuillère ondulante|ondulante', 'Spinnerbait|spinner bait,spinner', 'Chatterbait|chatter bait,chatter', 'Jerkbait|jerk bait,jerk', 'Swimbait|swim bait', 'Crankbait|crank bait,crank', 'Topwater|top water,leurre de surface,stickbait,popper', 'Jig|au jig,rubber jig', 'Drop shot|dropshot', 'Texas rig|texas', 'Carolina rig|carolina', 'Ned rig|ned', 'Pêche verticale|verticale,en verticale', 'Traîne|a la traine,traine,trolling', 'Leurre (autre)|au leurre,leurre'],
  'Pêche au coup': ['Flotteur fixe|', 'Flotteur coulissant|coulissant', 'Grande canne|a la grande canne', 'Anglaise|a l anglaise', 'Bolognaise|', 'Pêche au coup|au coup'],
  'Pêche au feeder': ['Feeder classique|feeder,au feeder', 'Method feeder|methode feeder'],
  'Pêche au posé': ['Pêche au vif|au vif,vif', 'Mort posé|mort pose,au mort', 'Pêche au ver|au ver,au lombric', 'Pêche au fond|au fond,au pose', 'Stalking|'],
  'Pêche de la carpe': ['Montage au cheveu|au cheveu,cheveu', 'Batterie|en batterie', 'Zig rig|zig'],
  'Pêche de la truite': ['Pêche au toc|au toc,toc', 'Vairon manié|vairon manie,au vairon', 'Bombette|a la bombette'],
  'Pêche à la mouche': ['Mouche sèche|seche,en seche', 'Nymphe au fil|au fil', 'Nymphe à vue|nymphe a vue,a vue', 'Mouche noyée|noyee', 'Streamer|', 'Mouche (autre)|a la mouche,au fouet']
};
export const TECHNIQUES = Object.entries(TECH).flatMap(([family, list]) => list.map(s => {
  const [name, al] = s.split('|');
  return { name, family, aliases: al ? al.split(',') : [] };
}));

export const RESULTS = { released: 'Capturé et remis à l’eau', kept: 'Capturé et conservé', lost: 'Décroché', missed: 'Raté' };
export const isCaught = c => c.result === 'released' || c.result === 'kept';

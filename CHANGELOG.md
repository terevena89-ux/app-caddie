# Caddie — journal des nouveautés

## 0.1.4 — 2026-12-26
- Corrigé : l’appli ne s’ouvrait plus sans réseau après la mise à jour d’une autre appli. Chacune ne supprime plus que ses propres anciennes copies.
- Une mise à jour ne supprime plus la copie de Firebase, nécessaire pour s’ouvrir hors ligne.
- Réseau faible : l’appli s’ouvre sur sa copie de secours au bout de 3 s.

## 0.1.3 — 2026-12-23
- Corrigé : les comptes de paiement et les notes pouvaient être remplacés s’ils étaient modifiés avant d’être reçus. L’appli attend maintenant de les avoir.

## 0.1.2 — 2026-12-18
- Réglages dans l’ordre commun à toutes mes applis : Caddie, puis Affichage › Données › Compte › À propos.
- Caddie : rubrique au démarrage, alerte des bons qui expirent (X jours avant), rappel des échéances d’abonnement sur l’accueil (X jours avant, 0 = jamais), total des abonnements par mois ou par an.
- Données : rappel de sauvegarde Excel (Jamais / 2 sem. / 1 mois) avec la date de la dernière sauvegarde.
- À propos : version, Nouveautés (ce journal), Réinitialiser cet appareil.
- Touche retour d’Android : ferme aussi les Notes et les écrans Thème / Nouveautés.

## 0.1.1 — 2026-12-04
- Version PC (écran de 1000 px et plus) : rubriques dans une colonne à gauche (avec Réglages), recherche toujours visible, bouton « Ajouter » écrit.
- Accueil en 2 colonnes ; Bons plans et Wishlist en 3 colonnes côte à côte ; Bons et Abonnements en tableaux (clic sur une ligne = fiche).
- Raccourcis clavier : « / » pour chercher, « N » pour ajouter, Entrée pour ouvrir une ligne, Échap pour fermer.
- Téléphone : rien ne change.

## 0.1.0 — 2026-12-04
- Première version.
- Accueil : bons qui expirent (14 jours), fins d'offre (essai gratuit ou tarif réduit), envies prioritaires, bons plans du moment.
- Bons : magasin, valeur, expiration (+ conditions, code, note) ; « Utilisé » ou expiré = disparaît, avec Annuler.
- Bons plans : promos récurrentes, cashback, avantages, avec rappel (chaque semaine, chaque mois, 1er week-end, période).
- Wishlist : Prioritaires / Envies / Un jour, options à comparer (moins chère en vert), comparateur de prix, Réflexion, Pour moi / À offrir.
- Abonnements : prix et fréquence, prochaine échéance, offre temporaire, compte de paiement, total par mois et par compte.
- Style Éditorial, une couleur par rubrique au choix (Réglages › Couleurs des rubriques), thème Auto / Clair / Sombre.
- Synchro Firebase, hors ligne, export / import Excel, Notes, mode démo (`?demo`).

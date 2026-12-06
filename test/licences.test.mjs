import { describe, expect, it } from 'vitest';
import { contientLaLicence, fichierDeLicence, jugerLicence } from '../src/licences.mjs';

describe('jugerLicence, logiciel', () => {
  it.each(['MIT', 'Apache-2.0', 'GPL-3.0-or-later', 'AGPL-3.0-only', 'MPL-2.0'])(
    'accepte %s',
    (spdx) => {
      expect(jugerLicence(spdx, 'logiciel').statut).toBe('ok');
    },
  );

  it('refuse une licence d’œuvre pour du code', () => {
    const r = jugerLicence('CC-BY-SA-4.0', 'logiciel');
    expect(r.statut).toBe('refuse');
    expect(r.message).toContain('une licence d’œuvre pour du code');
  });

  it('refuse une licence non approuvée par l’OSI', () => {
    expect(jugerLicence('Proprietary', 'logiciel').statut).toBe('refuse');
  });
});

describe('jugerLicence, œuvre', () => {
  it.each(['CC0-1.0', 'CC-BY-4.0', 'CC-BY-SA-4.0', 'CC-BY-3.0', 'CC-BY-SA-3.0'])(
    'accepte %s',
    (spdx) => {
      expect(jugerLicence(spdx, 'oeuvre').statut).toBe('ok');
    },
  );

  it.each([
    ['CC-BY-NC-4.0', 'NC'],
    ['CC-BY-ND-4.0', 'ND'],
    ['CC-BY-NC-SA-4.0', 'NC'],
  ])('refuse %s en nommant la clause %s', (spdx, clause) => {
    const r = jugerLicence(spdx, 'oeuvre');
    expect(r.statut).toBe('refuse');
    expect(r.message).toContain(`clause ${clause}`);
  });

  it('refuse une licence de code pour une œuvre', () => {
    expect(jugerLicence('MIT', 'oeuvre').statut).toBe('refuse');
  });
});

describe('jugerLicence, cas limites', () => {
  it.each(['NOASSERTION', 'Proprietary', '', '   ', undefined, null])('refuse %j', (spdx) => {
    expect(jugerLicence(spdx, 'logiciel').statut).toBe('refuse');
    expect(jugerLicence(spdx, 'oeuvre').statut).toBe('refuse');
  });

  it('accepte une expression dont chaque terme est accepté', () => {
    expect(jugerLicence('MIT OR Apache-2.0', 'logiciel').statut).toBe('ok');
    expect(jugerLicence('(MIT OR Apache-2.0)', 'logiciel').statut).toBe('ok');
    expect(jugerLicence('CC-BY-4.0 OR CC0-1.0', 'oeuvre').statut).toBe('ok');
  });

  it('accepte une exception WITH sur une licence acceptée', () => {
    expect(jugerLicence('GPL-3.0-or-later WITH Classpath-exception-2.0', 'logiciel').statut).toBe('ok');
  });

  it('refuse une expression dont un terme est refusé', () => {
    const r = jugerLicence('MIT AND CC-BY-NC-4.0', 'logiciel');
    expect(r.statut).toBe('refuse');
    expect(r.message).toContain('NC');
  });

  it.each([
    ['MIT WITH Commons-Clause', 'logiciel'],
    ['MIT and Apache-2.0', 'logiciel'],
    ['MIT or Apache-2.0', 'logiciel'],
    ['(MIT', 'logiciel'],
    ['MIT AND', 'logiciel'],
    ['CC-BY-4.0 WITH Commons-Clause', 'oeuvre'],
  ])('refuse %j', (spdx, nature) => {
    expect(jugerLicence(spdx, nature).statut).toBe('refuse');
  });

  it('nomme l’exception refusée et l’invalidité', () => {
    expect(jugerLicence('MIT WITH Commons-Clause', 'logiciel').message).toContain('Commons-Clause');
    expect(jugerLicence('(MIT', 'logiciel').message).toContain('expression SPDX invalide');
  });

  it.each(['GPL-2.0-only WITH Classpath-exception-2.0', 'Apache-2.0 WITH LLVM-exception'])(
    'accepte %s',
    (spdx) => {
      expect(jugerLicence(spdx, 'logiciel').statut).toBe('ok');
    },
  );

  it('refuse une nature inconnue', () => {
    expect(() => jugerLicence('MIT', 'autre')).toThrow();
  });
});

describe('fichierDeLicence (repli NOASSERTION)', () => {
  it.each([
    ['MIT', 'LICENSE-MIT'],
    ['MIT', 'LICENSE.MIT'],
    ['MIT', 'license-mit.md'],
    ['MIT', 'MIT-LICENSE.txt'],
    ['MIT', 'LICENCE-MIT'],
    ['Apache-2.0', 'LICENSE-APACHE'],
    ['Apache-2.0', 'LICENSE-APACHE-2.0'],
    ['Apache-2.0', 'LICENSE.apache2'],
    ['Apache-2.0', 'LICENSE-APACHE.txt'],
    ['BSD-3-Clause', 'LICENSE-BSD-3-Clause'],
    ['MPL-2.0', 'LICENSE-MPL'],
    ['GPL-3.0-or-later', 'COPYING'],
    ['GPL-3.0-only', 'LICENSE-GPL'],
    ['GPL-2.0-or-later', 'COPYING.md'],
    ['LGPL-3.0-or-later', 'COPYING.LESSER'],
    ['Unlicense', 'UNLICENSE'],
  ])('%s reconnue dans %s', (terme, nom) => {
    expect(fichierDeLicence(terme, ['README.md', nom])).toBe(nom);
  });

  it.each([
    ['MIT', 'LICENSE'],
    ['MIT', 'LICENSE.md'],
    ['MIT', 'COPYING'],
    ['MIT', 'LICENSE-MITX'],
    ['Apache-2.0', 'LICENSE-MIT'],
    ['GPL-3.0-only', 'COPYING.LESSER'],
    ['GPL-3.0-only', 'LICENSE-AGPL'],
    ['MIT', 'README.md'],
  ])('%s non reconnue dans %s', (terme, nom) => {
    expect(fichierDeLicence(terme, [nom])).toBeUndefined();
  });
});

describe('contientLaLicence (phrase caractéristique)', () => {
  const MIT = 'MIT License\n\nCopyright (c) 2026 X\n\nPermission is hereby granted, free of\n  charge, to any person obtaining a copy';
  const APACHE = '                                 Apache License\n                           Version 2.0, January 2004';
  const GPL3 = '                    GNU GENERAL PUBLIC LICENSE\n                       Version 3, 29 June 2007';
  it.each([
    ['MIT', MIT],
    ['Apache-2.0', APACHE],
    ['GPL-3.0-or-later', GPL3],
    ['GPL-3.0-only', GPL3],
    ['BSD-3-Clause', 'Redistribution and use in source and binary forms, with or without modification, are permitted. Redistributions in binary form must reproduce the above. Neither the name of the copyright holder'],
    ['ISC', 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted'],
    ['MPL-2.0', 'Mozilla Public License Version 2.0\n=================================='],
    ['AGPL-3.0-only', 'GNU AFFERO GENERAL PUBLIC LICENSE\n Version 3, 19 November 2007'],
    ['LGPL-3.0-or-later', 'GNU LESSER GENERAL PUBLIC LICENSE\n Version 3, 29 June 2007'],
  ])('%s : phrase trouvée (retours à la ligne compris)', (terme, texte) => {
    expect(contientLaLicence(terme, texte)).toBe(true);
  });
  it.each([
    ['MIT', APACHE],
    ['Apache-2.0', MIT],
    ['Apache-2.0', 'Apache License, Version 1.1'],
    ['GPL-3.0-only', 'GNU LESSER GENERAL PUBLIC LICENSE Version 3, 29 June 2007'],
    ['BSD-3-Clause', 'Redistribution and use in source and binary forms. Redistributions in binary form must reproduce the above.'],
    ['MIT', 'Ceci est la licence MIT, promis.'],
  ])('%s : phrase absente', (terme, texte) => {
    expect(contientLaLicence(terme, texte)).toBe(false);
  });
  it.each(['Unlicense', 'Zlib', 'LicenseRef-x'])('%s : pas de signature connue, null', (terme) => {
    expect(contientLaLicence(terme, 'This is free and unencumbered software')).toBeNull();
  });
});

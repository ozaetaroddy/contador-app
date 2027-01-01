import React from 'react';
import { ArrowRight, FileText, Lock, ShieldCheck } from 'lucide-react';
import AppLink from '../components/AppLink';
import PublicShell from '../components/PublicShell';

const CONTACT_EMAIL = 'ozaetaroddy@gmail.com';

const LEGAL_DOCS = {
  terms: {
    active: 'terms',
    icon: FileText,
    title: 'Términos y condiciones de uso',
    updated: 'Enero de 2027',
    intro:
      'Estos términos regulan el acceso y uso de ContadorApp, una aplicación de contabilidad y facturación electrónica para Ecuador operada por Roddy Ismael Ozaeta Cedeño (RUC 1314899178001) bajo la marca Ozaeta\'s Electronics. Al crear una cuenta o utilizar el servicio aceptas estas condiciones.',
    sections: [
      {
        heading: '1. Objeto del servicio',
        paragraphs: [
          'ContadorApp ofrece herramientas para administrar empresas, emitir y registrar comprobantes electrónicos, llevar contabilidad, inventario, bancos, activos fijos, calendario tributario y reportes.',
          'La aplicación es una herramienta de apoyo operativo y contable. No sustituye la responsabilidad profesional del contador ni el criterio de la administración tributaria. El usuario es responsable de revisar la información que registra y declara ante el SRI.',
        ],
      },
      {
        heading: '2. Cuenta y registro',
        paragraphs: [
          'Para usar el servicio debes crear una cuenta con datos veraces y mantener actualizada tu información de contacto. Eres responsable de custodiar tu contraseña y de toda actividad realizada con tu cuenta.',
          'Cada cuenta pertenece a un contador y administra únicamente las empresas en las que es propietario o miembro activo. Los roles dentro de una empresa delimitan qué acciones puede realizar cada usuario.',
        ],
      },
      {
        heading: '3. Planes y activación',
        paragraphs: [
          'ContadorApp no ofrece una versión gratuita. El servicio se presta únicamente mediante planes de pago (Pro y Business), con límites de empresas, usuarios, productos y facturas de venta mensuales.',
          'La activación de los planes es manual: al crear la cuenta el usuario solicita un plan y este queda pendiente hasta que un administrador lo active y coordine el pago. Una cuenta sin plan activo no puede crear empresas ni registrar productos o facturas de venta. No se realizan cobros automáticos ni débitos con tarjeta desde la aplicación. Los precios publicados están expresados en dólares de los Estados Unidos de América y no incluyen IVA.',
          'El uso del servicio está sujeto a los límites del plan activo. Si se supera un límite, las funciones afectadas pueden quedar bloqueadas hasta que se amplíe el plan.',
        ],
      },
      {
        heading: '4. Uso aceptable',
        paragraphs: [
          'Te comprometes a utilizar la aplicación conforme a la ley ecuatoriana y a no: (a) intentar acceder a cuentas o empresas ajenas; (b) interferir con la seguridad o disponibilidad del servicio; (c) almacenar contenido ilícito o malicioso; (d) revender o sublicenciar el servicio sin autorización escrita.',
          'Podemos suspender cuentas que incumplan estas condiciones o que representen un riesgo para la seguridad del sistema y de otros usuarios.',
        ],
      },
      {
        heading: '5. Datos y responsabilidad del usuario',
        paragraphs: [
          'El usuario conserva la titularidad de la información que registra. ContadorApp la almacena y procesa únicamente para prestar el servicio, conforme a la Política de privacidad.',
          'El usuario declara contar con las autorizaciones necesarias para registrar datos de sus clientes y empresas. La información de certificados digitales y credenciales del SRI se trata con medidas de cifrado y no se comparte con terceros fuera de las integraciones necesarias para emitir o consultar comprobantes.',
        ],
      },
      {
        heading: '6. Disponibilidad y limitación de responsabilidad',
        paragraphs: [
          'Procuramos mantener el servicio disponible y seguro, pero no garantizamos disponibilidad ininterrumpida ni ausencia de errores. Pueden existir mantenimientos programados o interrupciones por causas ajenas a nuestro control.',
          'En la medida permitida por la ley, no somos responsables por daños indirectos, lucro cesante, sanciones tributarias o pérdidas derivadas del uso incorrecto de la aplicación o de la información ingresada por el usuario.',
        ],
      },
      {
        heading: '7. Propiedad intelectual',
        paragraphs: [
          'El software, diseño, marca y contenidos de ContadorApp son propiedad de su titular. Se otorga al usuario una licencia de uso limitada, no exclusiva e intransferible para utilizar la aplicación conforme a estos términos.',
        ],
      },
      {
        heading: '8. Modificaciones',
        paragraphs: [
          'Podemos actualizar estos términos para reflejar cambios legales o funcionales. Publicaremos la versión vigente con su fecha de actualización y, si los cambios son relevantes, lo comunicaremos por correo o dentro de la aplicación.',
        ],
      },
      {
        heading: '9. Ley aplicable y contacto',
        paragraphs: [
          'Estos términos se rigen por las leyes de la República del Ecuador. Para consultas sobre estos términos puedes escribir a ' + CONTACT_EMAIL + '.',
        ],
      },
    ],
  },
  privacy: {
    active: 'privacy',
    icon: ShieldCheck,
    title: 'Política de privacidad',
    updated: 'Diciembre de 2026',
    intro:
      'Esta política describe cómo ContadorApp recopila, utiliza, almacena y protege los datos personales de sus usuarios y de las personas cuyos datos se registran en la aplicación, en cumplimiento de la Ley Orgánica de Protección de Datos Personales (LOPDP) del Ecuador.',
    sections: [
      {
        heading: '1. Responsable del tratamiento',
        paragraphs: [
          'El responsable es Roddy Ismael Ozaeta Cedeño (RUC 1314899178001), con marca Ozaeta\'s Electronics, Ecuador. Correo de contacto para asuntos de privacidad: ' + CONTACT_EMAIL + '.',
        ],
      },
      {
        heading: '2. Datos que recopilamos',
        paragraphs: [
          'Datos de la cuenta: nombre, correo electrónico, teléfono, contraseña (almacenada únicamente como hash), foto de perfil opcional y preferencias de uso.',
          'Datos de las empresas y su operación: RUC, razón social, dirección, contactos, productos, comprobantes electrónicos, asientos contables, movimientos bancarios y activos fijos que el usuario decide registrar.',
          'Datos técnicos: dirección IP, fecha y hora de acceso, registros de seguridad e identificadores de sesión necesarios para operar y proteger el servicio.',
        ],
      },
      {
        heading: '3. Finalidades',
        paragraphs: [
          'Prestar el servicio de contabilidad y facturación electrónica; autenticar y autorizar el acceso; aplicar los límites de los planes; enviar correos transaccionales (bienvenida, recuperación de contraseña, comprobantes y avisos solicitados); atender solicitudes de soporte y activación de plan; y mantener la seguridad e integridad del sistema.',
        ],
      },
      {
        heading: '4. Base legal y consentimiento',
        paragraphs: [
          'El tratamiento se basa en la ejecución del contrato de servicio, el consentimiento del usuario al crear la cuenta y aceptar estos documentos, y el cumplimiento de obligaciones legales aplicables.',
        ],
      },
      {
        heading: '5. Proveedores y encargados',
        paragraphs: [
          'Para operar el servicio utilizamos proveedores de infraestructura y comunicación que actúan como encargados del tratamiento: plataformas de alojamiento de la aplicación y de la base de datos, y un proveedor de correo transaccional (Brevo). También se intercambia información con los servicios del Servicio de Rentas Internas (SRI) cuando el usuario emite o consulta comprobantes.',
          'No vendemos ni cedemos datos personales a terceros con fines publicitarios.',
        ],
      },
      {
        heading: '6. Conservación',
        paragraphs: [
          'Conservamos los datos mientras la cuenta permanezca activa y durante los plazos necesarios para cumplir obligaciones legales, contables y tributarias. Los datos de empresas y comprobantes pueden mantenerse según los plazos que exige la normativa ecuatoriana.',
        ],
      },
      {
        heading: '7. Seguridad',
        paragraphs: [
          'Aplicamos medidas técnicas y organizativas razonables: cifrado de comunicaciones mediante HTTPS, almacenamiento de contraseñas con hash bcrypt, sesiones con caducidad, aislamiento de la información por empresa, validación de membresías y permisos, y cabeceras de seguridad en la aplicación y la API.',
          'Ningún sistema es absolutamente invulnerable. Si detectamos un incidente que afecte datos personales, adoptaremos medidas de contención y notificaremos conforme a la normativa aplicable.',
        ],
      },
      {
        heading: '8. Derechos del titular',
        paragraphs: [
          'Puedes ejercer tus derechos de acceso, rectificación, actualización, eliminación, oposición, portabilidad y limitación del tratamiento escribiendo a ' + CONTACT_EMAIL + ' o desde las opciones de tu cuenta. Responderemos en los plazos previstos por la LOPDP.',
        ],
      },
      {
        heading: '9. Menores e internacionalización',
        paragraphs: [
          'El servicio está dirigido a profesionales y empresas; no está destinado a menores de edad. Algunos proveedores de infraestructura pueden almacenar datos en servidores fuera del Ecuador; en esos casos exigimos medidas contractuales de protección equivalentes.',
        ],
      },
      {
        heading: '10. Cambios en esta política',
        paragraphs: [
          'Podemos actualizar esta política cuando cambien nuestras prácticas o la normativa. Publicaremos la versión vigente con su fecha de actualización.',
        ],
      },
    ],
  },
  cookies: {
    active: 'cookies',
    icon: Lock,
    title: 'Política de cookies y almacenamiento local',
    updated: 'Diciembre de 2026',
    intro:
      'ContadorApp utiliza almacenamiento local del navegador y cookies estrictamente necesarias para mantener tu sesión y tus preferencias. No usamos cookies publicitarias ni rastreadores de terceros.',
    sections: [
      {
        heading: '1. Qué almacenamos en tu navegador',
        paragraphs: [
          'Token de sesión: se guarda en localStorage para mantener tu sesión iniciada mientras navegas y se elimina al cerrar sesión o al expirar la sesión.',
          'Empresa activa: se guarda en localStorage para recordar con qué empresa estabas trabajando.',
          'Tema de la interfaz: se guarda en localStorage para recordar si prefieres el tema claro, oscuro o automático.',
          'Borradores de formularios: algunos formularios guardan borradores locales para evitar pérdida de datos si cierras la pantalla por accidente.',
        ],
      },
      {
        heading: '2. Cookies y terceros',
        paragraphs: [
          'La aplicación no incorpora cookies de publicidad, analítica comportamental ni redes sociales. Los proveedores de alojamiento pueden usar cookies técnicas estrictamente necesarias para la entrega y seguridad del servicio.',
        ],
      },
      {
        heading: '3. Cómo gestionar o eliminar estos datos',
        paragraphs: [
          'Puedes borrar el almacenamiento local desde la configuración de tu navegador o cerrando sesión en la aplicación. Ten en cuenta que, si eliminas el token de sesión, deberás iniciar sesión nuevamente.',
        ],
      },
      {
        heading: '4. Contacto',
        paragraphs: [
          'Si tienes preguntas sobre esta política, escríbenos a ' + CONTACT_EMAIL + '.',
        ],
      },
    ],
  },
};

export default function Legal({ kind = 'terms' }) {
  const doc = LEGAL_DOCS[kind] || LEGAL_DOCS.terms;
  const Icon = doc.icon;

  return (
    <PublicShell active={doc.active}>
      <article className="lp-legal">
        <div className="lp-legal-head">
          <span className="lp-kicker"><Icon size={14} /> Legal</span>
          <h1>{doc.title}</h1>
          <p className="lp-legal-updated">Última actualización: {doc.updated}</p>
          <p className="lp-legal-intro">{doc.intro}</p>
        </div>

        <div className="lp-legal-body">
          {doc.sections.map((section) => (
            <section key={section.heading}>
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}
        </div>

        <div className="lp-legal-foot">
          <div className="row gap-8 wrap">
            <AppLink to="/terminos" className={doc.active === 'terms' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>
              Términos
            </AppLink>
            <AppLink to="/privacidad" className={doc.active === 'privacy' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>
              Privacidad
            </AppLink>
            <AppLink to="/cookies" className={doc.active === 'cookies' ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm'}>
              Cookies
            </AppLink>
          </div>
          <AppLink to="/" className="btn btn-ghost btn-sm">
            Volver al inicio <ArrowRight size={14} />
          </AppLink>
        </div>
      </article>
    </PublicShell>
  );
}

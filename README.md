# El Águila Cocina — Administración

Panel de la cocina: ranchos, sus clientes, ruta del día, cobro quincenal y
mensajería. Diseñado para teléfono, sin paso de compilación — HTML, CSS y
JavaScript con módulos ES nativos.

La app del cliente vive en el repositorio `aguilacomidaapp` y usa el mismo
proyecto de Firebase.

---

## Qué resuelve

El Águila Cocina cocina todos los días y reparte en ranchos donde la gente paga
cada dos semanas. Antes no se llevaba registro de nada. Este panel registra:

| | |
|---|---|
| **Ranchos** | el lugar: contacto, **ubicaciones** (Casa 1, Bloque Norte…) y el servicio acordado — días, horario, ciclo de cobro |
| **Clientes** | cada persona que come, con su rancho y su **ubicación obligatoria**. Hereda el servicio del rancho; lo suyo es su **plan**: cuántas comidas lleva al día |
| **Precios** | una lista para todo el negocio: lo que cuesta una **quincena completa** en cada plan — 1 comida/día $75, 2 comidas/día $140. Se cambia en Ajustes |
| **La semana de cada quien** | qué días recibe y cuántas comidas cada día. Quien come de lunes a viernes paga menos; quien lleva una comida extra el sábado paga más. El precio se ajusta solo |
| **Libreta** | la libreta de papel, tal cual: rancho → ubicación → su gente, en orden. Sólo un buscador, sin filtros ni botones |
| **Clientes** | el tablero de trabajo: quién debe, quién va atrasado, quién está activo y quién tiene algo mal. Cobrar, pausar, reactivar y mandar mensaje sin salir de la lista |
| **Restricciones** | lo que cada quien no puede comer — *sin pollo*, *sin espagueti*. Se ven en la lista sin abrir a nadie, y en la ruta junto a su nombre |
| **Cobro** | ciclos de 14 días, **una factura por persona**, pagos y saldos, agrupados por rancho |
| **Caja** | cobrar en la tienda: buscar a la persona, cobrar, y su **recibo con folio** le aparece en su app al momento |
| **Cajas** | cada caja de la tienda con **su propia app** (`/caja`) y **su PIN**: su Inicio con el turno de esa caja, la Libreta, los Ranchos, los Clientes, el Programador y el mostrador (*Acción rápida*) — y nada más de la oficina. Se bloquea en los descansos y al cerrar el turno imprime su **corte** — lo cobrado, cuántos pagos y cuántos clientes pagaron |
| **Mensajes** | un hilo por cliente, con avisos automáticos de pagos y problemas |

**Por qué el rancho va primero.** Nadie come «en Mucci Farms»: come en Casa 1 de
Mucci Farms, y el chofer entrega por ubicación, no por persona. Por eso no se
puede registrar a nadie sin decir dónde está.

**Por qué se vende la quincena, no la comida.** El precio que se dice en la
puerta es «$140 la quincena», no «$9.50 la comida». Cobrar por comida entregada
obliga a cuadrar cuentas al cerrar el periodo y produce una cifra distinta cada
vez; un precio plano por plan se puede cobrar el primer día, a media quincena o
al final, que es exactamente como paga la gente.

**Y por qué aun así se ajusta.** No todos comen la misma semana. El precio del
plan cubre una **semana estándar** —12 días de servicio, lunes a sábado, dos
semanas— y lo que se sale de ahí se cobra por comida:

```
total = precio del plan + (comidas servidas − comidas de la semana estándar) × precio por comida
```

El precio por comida es el del plan repartido en la semana estándar:
**$75 ÷ 12 = $6.25**. Un número, en Ajustes, aplicado en los dos sentidos — un
día menos vale lo mismo que un día más.

| Caso | Cuenta | Total |
|---|---|---|
| 1 comida/día, lunes a sábado | el plan tal cual | **$75.00** |
| 1 comida/día, lunes a viernes | $75 − 2 × $6.25 | **$62.50** |
| 2 comidas/día, lunes a sábado | el plan tal cual | **$140.00** |
| 2 comidas/día + 1 extra los sábados | $140 + 2 × $6.25 | **$152.50** |

Toda quincena tiene exactamente dos de cada día de la semana, así que la cuenta
da lo mismo en cualquier periodo: se sabe desde el primer día cuánto va a costar
la quincena — y se paga **cuando termina**, nunca antes (ver *Cobrar en la
tienda*).

---

## Puesta en marcha

### 1. Requisitos en Firebase

En la [consola de Firebase](https://console.firebase.google.com/project/aguilacocina-24496):

1. **Authentication → Sign-in method →** activa **Correo electrónico/contraseña**.
2. **Firestore Database →** crea la base de datos en modo producción.
3. Publica las reglas e índices de este repositorio:

   ```sh
   npm install -g firebase-tools
   firebase login
   firebase deploy --only firestore:rules,firestore:indexes
   ```

### 2. La primera cuenta

Entra al panel con tu correo y tu contraseña de **Authentication**. Como el
proyecto todavía no tiene administrador, verás **Instalación nueva** y un botón
para quedarte como el primero. Un toque y estás dentro.

Eso pasa **una sola vez**: a partir de ahí el equipo se maneja desde el panel.

### 3. Agregar a alguien más

**Ajustes → Equipo → Agregar**, escribes su correo, listo. Esa persona entra
con ese correo y el panel se le abre solo.

Si todavía no tiene contraseña, la crea desde **Olvidé mi contraseña** en la
pantalla de entrada, o se la creas tú en **Authentication → Users → Add user**.

**Quitar el acceso** es el mismo lugar: **Ajustes → Equipo → Quitar**. Deja de
entrar de inmediato; su cuenta sigue existiendo y puedes volver a agregarla
cuando quieras.

Si alguien entra con un correo que no está en el equipo, ve **Sin acceso al
panel** — no un error — y la pantalla se convierte en el panel sola en cuanto lo
agregues.

Al agregar se escoge el acceso: **Panel completo**, o **Solo cocina** para la
cuenta de las computadoras donde se empaca (ver *La cocina sólo ve la
cocina*). Tocar a alguien en la lista lo cambia.

> **Por qué no basta con crear la cuenta en Authentication.** La `apiKey` de
> este proyecto es pública (tiene que serlo, va en el navegador) y la app de los
> ranchos necesita registro abierto por correo. Cualquiera puede crear una
> cuenta de Authentication contra este proyecto con la API pública de Firebase,
> sin pasar por ninguna de las dos apps — así que tener una no demuestra nada.
> Estar en la lista `staff`, que sólo un administrador puede escribir, sí.

### 4. Poner los precios

**Ajustes → Precios por quincena → Cambiar.** Vienen dos planes: 1 comida al día
$75 y 2 comidas al día $140. Cámbialos cuando quieras, o agrega otro plan si
alguien lleva tres comidas.

Cambiar un precio afecta **de aquí en adelante**: las facturas ya emitidas
conservan el precio con el que se emitieron, porque un cobro es un hecho, no una
fórmula que se recalcula.

Si alguien tiene un número de comidas sin plan, Ajustes te lo dice y esa persona
no se puede facturar hasta que exista el precio.

### 5. Registrar un rancho y a su gente

Son tres pasos y siempre en este orden:

1. **Ranchos → Nuevo.** El nombre, el contacto y el servicio: días, horario y
   el inicio del ciclo de cobro. Todo esto se aplica a **todos** los clientes de
   ese rancho. El precio no está aquí: es del plan de cada quien.
2. **Dentro del rancho → Ubicaciones → Agregar.** Casa 1, Bloque Norte,
   Invernadero 3 — como se le diga ahí. Un rancho sin ubicaciones no puede
   recibir gente, y el panel te lo dice.
3. **Dentro de la ubicación → Registrar cliente aquí.** Nombre, su **plan** (de
   la lista de precios), **su semana** y, si tiene, su correo.

**Su semana** es una fila por día: se prende o se apaga el día, y con el `+` se
agregan comidas extra en ese día de la semana, todas las semanas. El precio de
abajo se recalcula al instante y dice de dónde sale. Los días con extra quedan
marcados, y el chofer ve el número correcto en la ruta — tres comidas el sábado,
dos el resto.

Los días vienen del rancho al registrar a alguien, pero después **son suyos**:
cambiar los días del rancho no le toca la semana a quien ya está. El horario y
el ciclo de cobro sí siguen siendo del rancho.

Al guardar, el panel hace dos preguntas, en este orden:

1. **«¿Ya venía pagando?»** — para la gente que llevabas en el cuaderno. Ver
   abajo.
2. **«¿Va a pagar ahora?»** — porque casi siempre la persona está parada ahí
   mismo. Un toque y queda cobrada, con su recibo.

Las dos se saltan con un toque.

### Traer a la gente del cuaderno

Estos clientes llevan años en papel. Pasarlos al sistema no puede significar
capturar una factura por quincena por persona — para doscientas personas es una
semana de trabajo que nadie va a hacer, y los saldos simplemente nunca entrarían.

Por eso el panel pregunta lo único que el cuaderno sí dice: **¿cuándo pagó por
última vez?** De ahí y de su ancla de cobro salen solas las quincenas que
quedaron abiertas y lo que cada una cuesta.

Ese último pago fue **por la quincena que acababa de terminar** — aquí nadie paga
por adelantado. Quien pagó el sábado 10 pagó del 26 al 9; lo servido después,
del 10 en adelante, es lo que quedó abierto.

Aparece la lista de esas quincenas ya servidas, **cada una con su palomita**. La
que está en curso no aparece: se paga cuando termine. Puedes desmarcar la que
sepas que sí se pagó — un cuaderno no es una base de datos, y quien lo tiene en
la mano sabe cosas que el sistema no: un mes que alguien no estuvo, una quincena
que se pagó en efectivo y nunca se anotó.

Al confirmar se emite **una factura por quincena**, marcada como traída del
cuaderno, y el cliente queda «pagado hasta» el último día de la quincena que
pagó. A partir de ahí se cobra como cualquier otro: aparece en la lista con su
adeudo y se cobra en la caja.

**Lo que desmarcas también se anota.** Una quincena desmarcada queda escrita
como «ya pagada en el cuaderno» (una factura en $0), para que el sistema no la
vuelva a proponer después. Y si con la fecha que pusiste **no queda nada
pendiente**, el botón dice **Guardar: no queda debiendo nada**: guarda que
está al corriente hasta ese día, y el sistema deja de creer que debe todo lo
anterior.

Tres detalles de esa hoja:

- **Sin fecha no guarda nada.** Con la caja vacía, o con el año a medio
  escribir, el botón se apaga y pide la fecha: antes, una caja borrada se
  guardaba como «al corriente hasta ayer».
- **Quien viene del cuaderno ya comía aquí.** Al guardar, su «¿Desde cuándo
  come aquí?» se mueve al inicio de la última quincena que pagó (si decía una
  fecha posterior), para que la quincena en curso cuente como suya y se le
  cobre cuando termine. Sin eso, a alguien dado de alta hoy a media quincena
  se le trataba como recién llegado y esa quincena no se le pedía.
- **Una desmarcada por error se arregla en su factura.** Si a esa factura de
  $0 le pones su monto con «Corregir el monto», deja de decir «ya pagada en
  el cuaderno» y es una factura como cualquier otra.

Para alguien ya registrado, el mismo botón está en su ficha
(**Historial de pagos → Traer saldo del cuaderno**), mientras no tenga facturas.

**El correo es opcional.** Es lo que abre su app; muchos trabajadores no tienen
uno el día que los registras y eso no debe frenar el alta. Se agrega después
desde su ficha, en **Acceso a su app**. Cambiarlo mueve el acceso; borrarlo lo
quita. No hay códigos que compartir.

**Cambiar el servicio de un rancho** lo cambia para toda su gente: el panel te
dice a cuántos va a alcanzar antes de guardar. Las facturas ya emitidas no se
tocan.

**Mover a alguien** — de ubicación o de rancho — se hace desde su ficha, en
**Cambiar de ubicación**. Su fecha de pago, cada cuánto paga y los días que come
son suyos y se van con la persona. Al mover de rancho sólo toma lo que es del
rancho nuevo: el horario de entrega y los días de gracia.

Para eliminar una ubicación primero hay que mover a quien esté ahí, y para
eliminar un rancho primero hay que vaciarlo. Es a propósito: borrar en cascada
se llevaría entregas, facturas e historial de gente que sigue trabajando.

### 6. La libreta

La libreta de papel se leía en un orden y sólo uno: el rancho, luego un lugar de
ese rancho, luego la gente que está ahí, luego el siguiente lugar, luego el
siguiente rancho. La pestaña **Libreta** mantiene ese orden exacto y no le
agrega nada — un buscador y el libro.

Cada persona está puesta en el orden en que se pregunta en la puerta:

1. **Lo que no puede comer**, arriba de su propio nombre.
2. **Su nombre**, y al lado **su semana** y sus comidas extra.
3. **Sus pagos**, y si **DEBE**, está **PAGADO** o **AL CORRIENTE**.

Todo va en letra grande y con aire. Quien lee esto no está viendo un teléfono
con buena luz: está buscando un nombre desde el otro lado del mostrador. El
nombre del rancho es lo más grande de la página, y el veredicto de pago es una
palabra grande con su color — nunca sólo el color, que es justo lo que le falla
a la vista cansada.

**Sólo aparecen los clientes activos.** Quien está en pausa o se fue no está en
el libro; para eso está la lista de Clientes.

### 7. El día a día: la pestaña Clientes

Es la pantalla donde se trabaja. Responde en orden las cuatro preguntas que
realmente se hacen: **quién me debe · quién va atrasado · quién está activo ·
quién tiene algo mal**.

Los filtros de arriba son esas preguntas, con su cuenta al lado: *Vencidos*,
*Deben*, *Falta esta quincena*, *Pagados*, *Activos*, *En pausa*, *Inactivos*,
*Revisar*. Al lado del buscador hay un selector de rancho.

Cada renglón trae sus propias acciones, sin entrar a la ficha:

- El **botón de cobrar** abre la misma hoja de la caja.
- Los **tres puntos** abren: cobrar, ver ficha, mandar mensaje, editar,
  **poner en pausa**, **marcar inactivo** o **reactivar**.

Poner en pausa no pregunta nada — es reversible y pasa seguido, alguien se va
tres semanas. **Se puede pausar a cualquiera, deba o no**: lo que debe se queda
en su cuenta para cuando venga a pagar, y desde ese momento sale de la libreta
de empaque. Marcar inactivo sí pregunta: termina la relación, aunque lo que
deba sigue registrado y su historial se conserva.

**«Hasta cuándo come» pone la pausa solo.** Con un último día —desde *Último
día* en la Acción rápida, *Último día de pedido* en la cocina, o la ficha—, ese
día todavía se le empaca, y **al día siguiente queda en pausa solo**: sale de
la libreta y su ficha lo dice («Su último día fue el viernes 23 de octubre.
Desde el sábado 24 está en pausa»). Lo hace la primera computadora que se abra
esa mañana —o la que esté abierta cuando cambie el día—, y la pausa queda
anotada desde el día siguiente al último, aunque nadie abra el sistema ese día.
Se le cobra la quincena en la que estaba su último día, y ninguna después. Para
que vuelva, se le reactiva: eso le quita la fecha que ya pasó y entra a la
libreta a la mañana siguiente.

El día se escoge **en un calendario**, no entre unos cuantos botones: un mes en
pantalla, lunes primero, cada día un cuadro grande. Cualquier día sirve —en 4
días, en 6, el mes que viene—, con las flechas para cambiar de mes (hasta un año
adelante). Los días antes de hoy no se pueden tocar. El escogido dice
**«último»**, el siguiente dice **«pausa»**, los de en medio se sombrean, y
arriba lo dice en palabras: *«Último día: viernes 23 de octubre · El sábado 24 de
octubre queda en pausa»*. Si la persona ya tenía un último día, el calendario
abre con ese escogido, y al cambiarlo la confirmación dice el de antes.

**Dos cosas pasan solas.** La pantalla no espera a que alguien se acuerde:

1. **Quincenas cerradas sin facturar.** Al abrir Clientes, el panel busca los
   periodos que ya terminaron y nunca se facturaron —hasta cuatro atrás— y los
   ofrece en un aviso: *«3 facturas por emitir»*. Un toque muestra el desglose
   por rancho y otro las emite. Es el dinero que más fácil se pierde: comida ya
   cocinada que nadie cobró porque nadie se acordó de cerrar la quincena.
2. **Recordatorios en bloque.** Si hay gente con pago vencido, aparece
   *«Recordar a todos»*: manda a cada uno un mensaje en su propio chat con su
   saldo y su fecha vencida. Abrir veinte chats para escribir la misma frase es
   la razón por la que los recordatorios dejan de mandarse.

> Como no hay servidor, «solo» quiere decir **en cuanto alguien abre el panel**,
> en un toque — no de madrugada. Es la versión honesta de automático para una
> app sin backend, y aun así convierte una tarea que nadie recuerda en una que
> nadie puede pasar por alto.

**«Pagado hasta».** Cuando alguien paga, el panel le marca el último día de la
quincena que pagó — siempre un día ya servido, nunca uno por venir. Con eso
cada pantalla sabe qué quincenas ya pasaron por la caja sin leer facturas.

### Lo que no puede comer

En la ficha del cliente, **No puede comer**: escribes *sin pollo* y ya. El campo
ofrece primero las restricciones que la cocina ya usa, así se escriben una vez y
después se eligen — que es lo que evita que *sin pollo* se vuelva *Sin Pollo*,
*no pollo* y *sin pollo.* en un mes, y entonces nadie pueda contarlas.

Se ven en tres lugares, sin abrir a nadie:

- **En la lista de Clientes**, en el renglón de cada quien, con un filtro *Con
  restricciones* y búsqueda por restricción (*«espagueti»* encuentra a quien no
  lo come).
- **En la ruta**, en rojo junto al nombre en cada parada — es la línea que, si
  se pasa por alto, manda un plato que alguien no puede comer.
- **Arriba de la ruta**, contadas para cocinar: *«Hoy sin: sin pollo · 3,
  sin cerdo · 1»*. El cocinero necesita el número **antes** de servir, no
  mientras entrega cajas.

### 8. El historial de pagos

En la ficha de cada cliente, **Historial de pagos**: todo lo que ha pagado, con
folio, fecha, forma de pago y la quincena a la que fue cada pago. Arriba, el total y
**cuándo pagó por última vez** — que es la pregunta que más se hace y que antes
sólo se podía contestar abriendo factura por factura.

Es distinto de la lista de facturas de arriba a propósito: una factura dice lo
que se debía, un recibo dice lo que se entregó y cuándo.

### 9. Cobrar en la tienda

**Cobros → Cobrar** (o el botón *Cobrar* en Inicio). Escribe el nombre, tócalo,
confirma el monto.

**Cada quien paga lo que ya comió.** Quien empieza el miércoles 7 de octubre
paga el miércoles 21, por el 7 al 20. El panel ya trae puesto lo que debe de lo
ya servido —facturas abiertas y quincenas que ya terminaron y nadie había
facturado— y eso es lo primero que se paga, de lo más viejo a lo más nuevo.
Una quincena se puede pagar desde su último día; la de alguien que se va,
desde su último día de servicio.

**Todo pago entra. Nunca se rechaza.** El encargado lleva la cuenta de cuántos
pagos entraron, y aquí la gente paga unos días antes o unos días después. Las
fechas de un cliente pueden estar mal —su quincena corrida unos días, su fecha
de inicio, su último día— y un pago que pasó tiene que quedar en el sistema.
Así que se puede cobrar siempre, a cualquiera, sea cual sea su estado: al
corriente, en pausa, inactivo, que ya se fue o sin precio en su plan. Lo único
que no se acepta es un monto de cero.

- Si no debe nada de lo ya servido —quien paga unos días antes—, el monto ya
  viene puesto con **su quincena en curso** y el botón listo; el panel dice
  «Está al corriente con lo ya servido. Lo que pague hoy queda para su
  quincena en curso…», y el pago queda en esa quincena.
- Si da más de lo que debe, se paga lo que debe y **lo que sobra queda a
  cuenta** de la quincena en curso, y de las siguientes si alcanza.
- Si no hay quincena donde ponerlo —ya no viene, o su plan no tiene precio—,
  el pago entra completo y queda **a cuenta** en su recibo.

Antes de cobrar, el panel dice en palabras a qué va el dinero —«Paga 26 sep –
9 oct. Lo que sobra queda a cuenta de 10 – 23 oct»—, para que no haya
sorpresas con la persona enfrente. Lo que queda a cuenta no mueve «pagado
hasta» ni se marca como pago por adelantado: cuando esa quincena termina, ya
está pagada.

**Un pago no mueve ninguna fecha.** Se registra con el día en que se pagó, tal
cual, y la quincena del cliente se queda donde está —aunque sea su primer
pago—: antes, el primer pago llevaba su quincena al día de cobro anterior, y a
quien pagaba unos días antes o después se le corría. En el panel, *Fijar su
quincena con este pago* sigue ahí, apagado, para quien de verdad empieza ese
día; en la cocina no existe.

**Si algo falla, el pago entra igual.** Si no se puede leer lo que debe o
repartir el pago en sus quincenas —sin internet, la base de datos en su límite
del día, un registro con datos que no se entienden—, el pago se guarda entero
como su propio recibo, **a cuenta**, con su folio, y marcado **«Por revisar»**
en el mostrador. Sin internet se queda en esa computadora y se sube solo al
volver la conexión. El recibo de ese pago dice *PAGO RECIBIDO* (no «al
corriente» ni un saldo que no se calculó), y en el panel explica por qué quedó
así. Con internet, el botón **Repartir en sus quincenas** de ese recibo lo
pone donde va: el recibo retenido se cancela con la fecha de ese día y el
mismo dinero entra otra vez, ese mismo día y con la misma forma de pago, ahora
repartido. El total del día no cambia y el recibo nuevo dice de cuál salió.

Al terminar sale el **recibo con folio** (`R-260821-WPUF`), y ese mismo recibo
aparece en la app de la persona en segundos, junto con un aviso en su chat. El
recibo impreso dice quién pagó, cuánto, cómo y en qué quedó (*queda al
corriente* o *queda debiendo*). **No dice qué quincena «cubre» ni cuándo es el
próximo pago**: en papel, las dos cosas se leían como una promesa de comida
pagada por adelantado. La quincena se ve en el panel y en la app.

**Salen dos recibos separados**: primero el **del cliente**, que se le entrega,
y un momento después el **de la tienda**, que se queda. Cada uno se manda a la
impresora como un trabajo aparte, porque la impresora corta cuando termina un
trabajo — dos páginas de un mismo trabajo le salían pegadas en una sola tira.
Tocar *Imprimir recibo* dos veces seguidas no saca cuatro.

En la computadora de la tienda conviene abrir Chrome con `--kiosk-printing`,
igual que en la cocina (ver *Que la etiqueta salga sin preguntar nada*): así
los dos salen solos. Sin esa bandera, cada uno abre el cuadro de imprimir y hay
que confirmar dos veces. Si la impresora tiene cortador, en su configuración de
Windows debe estar en *cortar al final del documento* (así viene casi siempre).

En la pantalla de Cobrar, abajo, está lo **cobrado hoy** con todos los recibos
del día: es lo que se necesita para cerrar la caja en la noche.

### Pagos que quedaron por adelantado

Antes de esta regla, el panel ponía un pago sin factura abierta en la quincena
que *empezaba*. Quien pagaba el sábado 10 por el 26 al 9 quedaba como «pagado
hasta el 23», y el 24 —cuando venía a pagar del 10 al 23— parecía que no debía
nada.

El panel los encuentra solo y los avisa arriba en **Clientes**: *«N clientes
con pago por adelantado»*. **Revisar** muestra a cada uno con lo que cambia, y
**Corregir** lo hace. También sale en la ficha de la persona y en la pantalla
de cobrar, con un botón para corregirlo ahí mismo — pero nunca detiene el
cobro. Lo que el mostrador deja a cuenta a propósito (ver arriba) no es esto y
no se toca.

Corregir mueve cada uno de esos pagos a **la quincena anterior**, que es la que
pagaron. Si esa quincena no tenía factura se emite, pagada; la quincena en curso
queda sin factura —todavía no se debe— y una ya servida que se queda sin pago
vuelve a deberse. «Pagado hasta» baja al último día ya servido. Los pagos se
mueven del más viejo al más nuevo, así que una cadena entera —meses de pagos
una quincena corridos— regresa junta.

No adivina. Se queda donde está, con su razón a la vista, el pago hecho dos
quincenas antes, el de alguien que todavía no empezaba (si sí comía antes,
corrige *¿Desde cuándo come aquí?* y vuelve a revisar), y el que iría a una
quincena que ya pagó otro pago. Al revisarlo deja de avisar.

**Los recibos no se tocan**: siguen diciendo cuánto pagó y cuándo. Lo que cambia
es a qué quincena va cada pago, y eso se lee de las facturas — por eso el recibo
en pantalla dice *«Es por 26 sep – 9 oct · se movió aquí»*. Cancelar un pago
movido lo quita de donde está ahora.

### Cancelar un pago hecho por error

Abre el recibo y toca **Cancelar este pago**. Llegas a él por cualquiera de
estos caminos:

- **Cobrar → Recibos de hoy** — lo más rápido si acabas de cobrarlo.
- **Ficha del cliente → Historial de pagos** — toca el pago.
- **Desde la factura** — toca el pago en «Pagos recibidos».

Antes de hacer nada te dice exactamente qué va a pasar: cuánto se le quita de la
cuenta, **qué quincenas vuelven a quedar pendientes** y que el cliente lo verá.

**Se cancela el pago completo, no una parte.** Un cobro de $280 puede haber
saldado dos quincenas; deshacerlo factura por factura dejaría la cuenta a medias
y dos correcciones distintas en la app del cliente. Se cancela el recibo y todo
lo que pagó se reabre junto.

**El recibo no se borra.** Queda tachado, marcado como cancelado, y se escribe
un segundo recibo en negativo que lo referencia — como se corrige un libro de
caja. Los dos quedan visibles para los dos lados, que es la única forma de que
la cuenta se pueda verificar después.

**Cancelar deshace todo lo que hizo el pago, no sólo el dinero.**

- Si el pago fue de más y el sobrante quedó en quincenas que todavía no se
  sirven, las facturas que se escribieron para eso **se quitan** con el pago
  (mientras nadie más les haya puesto dinero ni las haya corregido). Antes se
  quedaban, y cada una se volvía deuda al pasar su fecha.
- Si el pago se cobró con **«Fijar su quincena con este pago»**, el día de
  pago **regresa a como estaba**, y con él se van las facturas que ese pago
  escribió sobre el ciclo que fijó. Si después de ese pago ya se cobró otro,
  ya se facturó otra quincena sobre ese día de pago, o alguien movió el día,
  no se toca: el aviso de cancelación lo dice para que lo revises en su ficha.
- «Pagado hasta» vuelve **exactamente** a donde estaba antes de ese pago
  (mientras no se haya cobrado otro después). Cobrar y cancelar deja la
  cuenta pidiendo lo mismo que pedía.
- Una factura que ya existía antes del pago no se quita, aunque quede vacía.
- La pregunta antes de cancelar dice lo que va a pasar con cada parte: lo ya
  servido que pagó **vuelve a quedar pendiente**, y lo que estaba a cuenta de
  lo que todavía no se sirve **se quita con el pago**.

Esto vale para los pagos cobrados desde la versión 86: el recibo guarda cómo
estaba todo antes (`created`, `paidThroughWas`, `cycleWas`). De un recibo
anterior sólo se quitan las facturas vacías de quincenas sin servir; su día de
pago se revisa a mano.

### 10. Empacar la comida

Todas las mañanas hay que llenar las charolas farma por farma, y eso se hace
en dos computadoras a la vez: una colaboradora lleva la **Libreta 1** y otra la
**Libreta 2**.

> En toda la parte de empaque se dice **farma**, que es como le dicen en la
> cocina. El resto del panel todavía dice *rancho*: es lo mismo.

**Configurarlo** — en el panel, *Empaque → el engrane de arriba*. Ahí se
reparten las **ubicaciones** entre las dos libretas, se pone el **orden** en
que se empaca cada una (ver [El orden de empaque](#el-orden-de-empaque)), se
da de alta a cada
persona que trabaja en la cocina con su PIN y lo que puede hacer (ver
[Usuarios y permisos](#usuarios-y-permisos)), y se prende o apaga la etiqueta
automática. En la computadora de la cocina el engrane no aparece: la
configuración es del panel.

La unidad es la ubicación, no la farma: una farma como #332 Morsea tiene casas
repartidas por kilómetros, y la cocina las divide entre las dos personas por
dónde están, no por de quién es el portón. **Casa 1 puede ir en la Libreta 1 y
Casa 4 en la Libreta 2.** Si una farma entera va a una sola libreta, hay un
botón *Toda la farma* que lo hace de un toque.

Cada ubicación va en una sola libreta, o la misma comida se empaca dos veces.
**Una libreta no le puede quitar una ubicación a la otra:** lo que ya está
asignado sale con candado, y para moverlo hay que quitarlo primero de donde
está, guardar, e irlo a escoger en la otra. Son dos actos a propósito — antes
era un toque, y un toque es también como alguien mueve una casa sin darse
cuenta de que la movió.

Mientras está suelta, esa ubicación no está en ninguna libreta y el aviso de
arriba lo dice, que es justo lo que alguien a media mudanza tiene que poder ver.

Y si una ubicación **con gente adentro** queda fuera de las dos, la pantalla lo
avisa, porque esa comida no se empacaría. Una ubicación vacía no se avisa — una
casa sin nadie no es un problema.

#### El orden de empaque

Las señoras empacan en un orden, y no es farma por farma: es **ubicación por
ubicación**, en el orden en que se carga la camioneta. En cada libreta,
*Orden de empaque* abre una ventana grande con dos columnas: a la izquierda
**El orden**, numerado; a la derecha **Por acomodar**, lo que todavía no está
en el orden, agrupado por farma.

Una libreta puede tener cuarenta ubicaciones, así que todo está hecho para
encontrar rápido:

- **El buscador** de arriba busca en las dos columnas por ubicación y por farma
  a la vez: «casa 4», «morsea», «mucci casa 2». Si lo escrito apunta a una sola
  ubicación por acomodar, Enter la pone en el orden.
- **Armar el orden tocando.** *Empezar de cero* pasa todas a *Por acomodar*, y
  se van tocando en el orden en que se empacan: cada una entra al final. Es la
  forma más fácil de poner el orden la primera vez — se recorre la ruta y se
  toca.
- **Mandar una a otro lugar.** El número de cada ubicación es un botón: se toca,
  se escribe a dónde va (por ejemplo 3) y se va ahí, venga de donde venga. Para
  moverla uno o dos lugares están las flechas, o arrastrarla de la manija (⠿).
- **✕** la saca del orden y la regresa a *Por acomodar*.

Nada se guarda hasta *Guardar orden*, y cerrar la ventana deja todo como
estaba. Lo que quede en *Por acomodar* al guardar se va al final, en el orden
de siempre — ninguna ubicación se queda fuera de la libreta. *Ordenar por
farma* la deja como el cuaderno.

- **Las ubicaciones de distintas farmas se pueden intercalar.** Casa 1 de
  Mucci, luego el Bloque de Morsea, luego Casa 2 de Mucci. La pantalla de
  empaque dice cada vez qué farma sigue y qué ubicaciones de ella vienen; si el
  orden sale de una farma y regresa a ella después, es otro tramo, con sus
  propias bolsas — los platos se empacaron en otro momento.
- **Una ubicación nueva no se pierde.** Si después se agrega una casa a la
  libreta, entra justo después de la última ubicación de su farma (o al final,
  si su farma no tenía ninguna). Se empaca igual, y se puede mover cuando
  convenga.
- **Escoger ubicaciones no revuelve el orden.** Qué ubicaciones tiene una
  libreta y en qué orden se empacan son dos cosas guardadas aparte; guardar una
  no toca la otra, ni nada de la otra libreta.
- **Mientras nadie ponga un orden, sigue el de siempre:** las farmas en el
  orden en que se agregaron y, dentro de cada una, sus ubicaciones como en el
  cuaderno. La gente de una misma ubicación va por nombre.

Las tarjetas de las libretas, en *Configurar*, enseñan sus ubicaciones con su
número en ese orden.

Quien no tenga ubicación puesta, o la tenga borrada, cae en un cajón llamado
*Sin ubicación* que también se asigna a una libreta. Así nadie desaparece de la
única lista que decide si come.

**Empacar** — desde el menú de la cocina, *Empacar* → la libreta, y la pantalla
va pasando de uno en uno: primero la farma («One Floral · 8 personas») y después
cada persona, con sus **restricciones en rojo** y su nota. Se avanza con el
botón grande, con la barra espaciadora o con →; se regresa con ←.

Las dos computadoras se ven entre ellas: quien llega segunda alcanza a ver que
la primera ya va por la mitad de la Libreta 1, que es lo que evita que la misma
comida se empaque dos veces y la otra farma no se empaque nunca.

#### Usuarios y permisos

Cada persona que trabaja en la cocina tiene su usuario: su **nombre**, su
**PIN** y **qué puede hacer**. Se dan de alta sólo desde el panel, en
*Empaque → Configurar → Usuarios → Nuevo usuario*:

1. **El nombre**, como lo va a ver en la pantalla.
2. **El PIN**, de 4 a 8 números. Dos personas activas no pueden tener el mismo,
   ni uno que empiece igual que el de otra (4821 y 48210): el teclado deja
   entrar en cuanto lo escrito es un número, y el corto abriría antes de
   teclear el largo. El panel no deja guardarlo y dice con quién choca. Si ya
   había dos así de antes, el corto entra tras una pausa de un segundo.
3. **Su libreta**: la que le toca. Con libreta, *Empacar* la lleva directo a
   ella, sin escoger, y *Organizar libreta* abre esa misma. *Ninguna* le deja
   escoger cada vez. Dos personas pueden tener la misma —la de la mañana y la
   de la tarde—: el panel lo dice. La tarjeta de cada libreta dice quién la
   empaca, y en la lista de libretas de la cocina la suya dice *Tu libreta*.
4. **Qué puede hacer**: un interruptor por cada botón del menú de la cocina.
   *Todo* y *Nada* los prenden o apagan juntos.

| Permiso | Qué abre |
|---|---|
| Empacar | Escoger una libreta y empacarla, con sus etiquetas |
| Nueva farma | Dar de alta una farma con sus ubicaciones |
| Calendario semanal | Cambiar qué días tiene pedido una persona |
| Cantidad de pedidos | Cambiar cuántos pedidos lleva al día (1 ó 2) |
| No puede comer | Cambiar lo que una persona no puede comer: no pollo, no puerco… |
| Organizar libreta | Acomodar el orden de su libreta y meterle las ubicaciones nuevas que no están en ninguna |
| Nuevo cliente | Dar de alta a una persona en una farma |
| Pausar o reactivar | Poner a alguien en pausa, o volverlo a activar |
| Último día de pedido | Poner hasta qué día recibe pedido una persona |

En la cocina, la persona escribe su PIN y cae directo en su menú, que trae
**sólo los botones que tiene permitidos**. No es sólo el menú: si alguien sin
*Empacar* entra a una libreta escribiendo la dirección a mano, tampoco le abre.

Los cambios llegan solos. Si el encargado le apaga un permiso a alguien que
está trabajando, el botón desaparece de su pantalla en ese momento; si lo
desactiva, la pantalla regresa al teclado y su PIN deja de servir. La lista del
panel nunca enseña los PIN: dice cuánto puede hacer cada quien —«Puede hacer
todo», «Solo empacar», «5 de 9 permisos»—, su libreta si tiene, y nada más.

**Quien ya existía puede hacer todo.** Los usuarios dados de alta antes de los
permisos no tienen ninguno guardado y ven todos los botones, como hasta hoy.
La primera vez que alguien los edite y guarde, quedan escritos uno por uno.

**Un botón nuevo** —como *No puede comer* u *Organizar libreta*— le aparece solo
a quien podía hacer todo. A quien el encargado le había recortado el menú no se le agrega: se lo
tiene que prender en su usuario.

Lo que se hace desde el menú de la cocina queda **firmado con el nombre de
quien lo hizo**, no con el de la cuenta de la cocina.

> **El PIN y los permisos no son un candado.** Deciden qué enseña la pantalla
> de la cocina, que ya está dentro de una cuenta compartida: con esa cuenta,
> en esa misma computadora, también abre el panel completo. Sirven para que
> cada quien vea sólo lo suyo y para que quede escrito quién hizo qué. Si
> alguien de verdad no debe poder hacer algo, la respuesta es que esa
> computadora no tenga la cuenta, no un interruptor apagado.

#### Nueva farma desde la cocina

*Nueva farma* da de alta una farma en tres pasos: el **nombre**, sus
**ubicaciones** —se escribe una, *Agregar* o Enter, y así hasta tenerlas
todas— y revisar.

- No deja repetir una farma que ya existe, ni la misma ubicación dos veces,
  aunque cambien las mayúsculas.
- No deja darla de alta sin ubicaciones: nadie podría registrarse ahí.
- Lo demás —contacto, teléfono, horario, ciclo de cobro— queda con los valores
  de siempre (pedidos de lunes a sábado) y se completa después desde el panel,
  en *Ranchos*. Desde ese momento ya aparece en *Nuevo cliente*.
- Una farma nueva todavía no está en ninguna libreta. Sus ubicaciones salen en
  *Organizar libreta* marcadas *Nueva*, para meterlas en la libreta donde van
  —también se puede desde *Empaque → Configurar*—. Mientras no estén en
  ninguna, el aviso de ubicaciones sin libreta lo dice.

#### Nueva ubicación, desde el mostrador

En la *Acción rápida* del panel, **Nueva ubicación** le agrega casas a una
farma que ya existe: se escoge la farma, se escriben las ubicaciones —una por
una, *Agregar* o Enter— y se revisa antes de guardar, con las que ya tenía a
la vista. No deja repetir una que la farma ya tiene, aunque cambien las
mayúsculas. Se guardan todas de una vez y en ese momento ya salen en *Nuevo
cliente*. Como las de una farma nueva, todavía no están en ninguna libreta:
salen *Nuevas* en *Organizar libreta*. *Nueva farma* también está ahí, la
misma de la cocina.

#### Organizar libreta

Es el mismo *Orden de empaque* del panel, desde el menú de la cocina. Abre la
libreta de quien lo toca —o pregunta cuál, si no tiene— con **El orden** a la
izquierda y **Por acomodar** a la derecha. En *Por acomodar* también salen,
marcadas **Nueva**, las ubicaciones que no están en ninguna libreta: una casa
recién dada de alta, la de una farma nueva. Tocarla la mete en esta libreta,
al final del orden, y desde ahí se manda a su lugar con el número, las flechas
o la manija. Las nuevas que no se toquen se quedan sin libreta. Nada se guarda
hasta *Guardar orden*, y la otra libreta no se toca: si mientras tanto alguien
metió esa misma casa en la otra, se queda en la otra.

#### Las etiquetas que salen solas

Cada bolsa lleva la comida de **cuatro personas** —de una comida o de dos cada
una—, todas **de la misma ubicación**, y se cierra. Por eso salen dos clases de
etiqueta, las dos en el mismo papel de **100 × 50 mm**:

1. **La de la bolsa**: **la farma y su ubicación**, grandes, para quien la
   lleva, y arriba de la farma, más chico, **EL ÁGUILA**. Una por bolsa. La
   etiqueta especial también lleva EL ÁGUILA arriba.
2. **La de cada persona, una por comida**: dos para quien lleva dos, una para
   quien lleva una. Cada una va encima de su recipiente, dentro de la bolsa.

Una bolsa nueva empieza cada cuatro personas **o cuando cambia la ubicación**,
aunque a la anterior le quepa gente: una bolsa se deja en una sola casa, y su
etiqueta dice esa. Una ubicación con más de cuatro se parte de a cuatro: **diez
personas en la misma ubicación son tres etiquetas de bolsa**, una antes de la
persona 1, otra antes de la 5 y otra antes de la 9. Una persona sola en su casa
también es una bolsa, con su etiqueta. Por ejemplo, Georgia con seis en Casa
Azul, cuatro en Casa Roja y una en Casa Verde, sin que el recorrido cambie en
nada:

| En la pantalla | Lo que sale |
|---|---|
| La farma | GEORGIA / CASA AZUL |
| Persona 1 a 4 (Casa Azul) | Las suyas: dos si lleva dos, una si lleva una |
| Persona 5 (Casa Azul) | GEORGIA / CASA AZUL, y luego las suyas — ya pasaron cuatro |
| Persona 6 (Casa Azul) | Las suyas |
| Persona 7 (Casa Roja) | GEORGIA / CASA ROJA, y luego las suyas — cambió la casa |
| Persona 8 a 10 (Casa Roja) | Las suyas |
| Persona 11 (Casa Verde) | GEORGIA / CASA VERDE, y luego las suyas |

Todo lo de una diapositiva sale junto, en un solo envío a la impresora y en el
orden en que se pega: primero la bolsa, luego las tapas. Si se aprieta
*Siguiente* muy rápido, cada envío espera su turno: no se pierde ni se repite
ninguna etiqueta. Abajo, chico, la
etiqueta de la bolsa lleva el día y la libreta, como todas. Una farma sin
ubicaciones lleva en su bolsa solo el nombre de la farma.

En la pantalla, cada persona dice en qué bolsa va —*Bolsa 2 de 4*— y la farma
dice cuántas bolsas son. Si una farma está repartida entre las dos libretas,
cada libreta hace sus propias bolsas con su gente. Cuántas personas van por
bolsa es un solo número (`BAG_SIZE` en `js/lib/packing.js`).

**La libreta sigue donde se quedó.** Si se sale al menú —a cambiar lo que
alguien no come, a ver el tablero— o se cierra el navegador, al volver a
entrar sigue en la misma persona, sin imprimir nada (sus etiquetas ya
salieron), y el siguiente *Siguiente* imprime como siempre. La tarjeta de la
libreta lo dice antes de entrar: *Sigues en Rafael Núñez · 23 de 174*.

- Se acuerda de la persona, no del número: si mientras tanto llegó alguien a
  una casa de antes, sigue en la misma persona.
- Si la persona en la que iba ya no está hoy —la pausaron, o pasó a la otra
  libreta—, vuelve a la de antes, para que *Siguiente* traiga e imprima a la
  que sigue y nadie se quede sin etiquetas.
- Lo guarda **esa computadora**, para ese día; cada libreta lleva su propio
  lugar. Nada de esto se escribe en Firestore.
- Solo la primera vez del día empieza en la primera farma, con la etiqueta
  de su primera bolsa. **Terminar** olvida el lugar: si se vuelve a abrir
  después, empieza desde arriba.
- **Si llega alguien a una casa que ya pasó**, *Siguiente* nunca lo traería:
  sólo va para adelante. Por eso sale arriba un aviso amarillo —*Falta alguien
  que se agregó antes de donde vas · Abel Ortiz · Georgia · Casa Azul · 2
  comidas*— con **Imprimir sus etiquetas** (sólo las suyas, una por comida,
  sin bolsa) y **Ya lo empaqué**, que lo quita. Se queda hasta que alguien
  diga que ya está.
- Una tecla que se queda apretada no pasa a la gente de corrido, y Ctrl o Alt
  con una flecha son del navegador, no de la libreta.
- Si la libreta se queda abierta pasada la medianoche, regresa sola al menú,
  que abre en el día nuevo.

Regresar no imprime nada: eso es para revisar un nombre ya empacado, y una
etiqueta por cada revisión es un rollo perdido para el miércoles. Volver a
avanzar sí imprime, que es como se repone una etiqueta atorada. Y hay botones
para no tener que moverse:

- **Imprimir otra etiqueta**, en cada persona: saca una más de esa persona,
  una sola, para un recipiente que la necesite.
- **Volver a imprimir la etiqueta de la bolsa**, en la farma (su bolsa 1) y en
  la persona que empieza cada bolsa siguiente (esa bolsa). La primera farma no
  tiene ninguna diapositiva antes a la cual regresar.

**El interruptor de arriba a la derecha** — *Siguiente imprime* — apaga y
prende con un clic lo que sale solo, sin desconectar la impresora. Apagado se
pone rojo y dice *Siguiente no imprime*: se puede ir para atrás y para
adelante todo lo que se quiera sin que salga ni una etiqueta. Al prenderlo no
sale nada por sí solo; sale desde el siguiente *Siguiente*. **Los botones que
dicen «imprimir» imprimen siempre**, prendido o apagado: apretar uno es
decidirlo.

- Es **solo de esa computadora**: no apaga la de la otra libreta.
- **Se recuerda por ese día**: si se cierra el navegador o se sale de la
  libreta, sigue apagado al volver. Al día siguiente amanece prendido, para
  que una pausa olvidada no deje a nadie sin etiquetas.
- *Empaque → Configurar → Imprimir las etiquetas solas* sigue siendo el
  interruptor de toda la cocina; con ése apagado, el de la pantalla no
  aparece, ni los botones de imprimir.

**Etiqueta especial**, también arriba a la derecha, es para una bolsa que no
es de cuatro —dos personas, o tres—. Abre la farma de la pantalla, casa por
casa, con la persona en la que va marcada *Aquí vas*. Se toca a quién lleva la
bolsa y *Imprimir etiqueta* saca una: la farma, la ubicación (o las
ubicaciones, si van de casas distintas), los nombres con **×2** para quien lleva
dos, y abajo cuántos son: «2 personas · 3 comidas». No cambia el recorrido ni
guarda nada; es solo una etiqueta.

| Etiqueta | Cuándo sale | Qué dice |
|---|---|---|
| De la bolsa | Sola, cada cuatro personas o cuando cambia la casa | La farma y la ubicación |
| De cada persona | Sola, al llegar a esa persona; una por comida | El nombre, la farma y la casa, preferencias, nota, el QR |
| Especial | Cuando se aprieta *Etiqueta especial* | La farma, la ubicación, los nombres escogidos y cuántos son |

**La etiqueta de cada persona** lleva, de arriba abajo: el nombre grande en
mayúsculas, una raya, la farma y la ubicación, las preferencias, la nota, y al
pie el día, la libreta y el número de la persona —y, para quien lleva dos,
*1/2* y *2/2*—. A la izquierda un **QR de 32 mm** que lleva a la página donde
esa persona instala su propia app, con su correo ya escrito.

**El aviso de un día sin servicio.** Cuando la cocina va a cerrar un día, todas
las etiquetas lo dicen desde tres semanas antes, en un recuadro: **NO HABRÁ
SERVICIO · 25 DE DICIEMBRE Y 1 DE ENERO**. Es lo único de la cocina que llega
todos los días a cada persona. Sale en las tres clases de etiqueta, donde cada
una tiene blanco, para que lo demás quede como estaba:

| Etiqueta | Dónde va el aviso | Qué cambia en lo demás |
|---|---|---|
| De cada persona | En su columna, entre su nota y el pie | Nada: cada renglón queda donde estaba y del tamaño que tenía |
| De la bolsa | Junto a EL ÁGUILA, a su derecha | La farma y la casa bajan una décima donde estaban a su tamaño más grande; las largas, nada |
| Especial | En un renglón a todo lo ancho, bajo los nombres | La farma, las casas y los nombres bajan juntos, sólo lo que haga falta; todos los nombres siguen completos |

- **Nunca se corta.** Todos los demás renglones de una etiqueta terminan en
  «…» cuando no caben; el aviso no: se mide en la computadora y se ajusta
  hasta que cabe entero, dentro del margen.
- **Se quita solo.** Dice los días que faltan contando desde el día que se
  empaca: hasta el 24 de diciembre, los dos; del 25 al 31, sólo «NO HABRÁ
  SERVICIO EL 1 DE ENERO»; desde el 1 de enero, nada, y la etiqueta vuelve a
  ser exactamente la de antes.
- **Siempre en español**, aunque la computadora de la cocina esté en inglés: no
  es para quien empaca, es para quien abre el recipiente.
- **Es sólo el aviso.** Las libretas, las listas de empaque, las rutas y lo que
  se cobra en el periodo no saben nada de esos días: ahí siguen siendo días
  normales.
- **Los días están en un solo lugar:** `CLOSED_DAYS`, en
  `js/lib/closed-days.js`. Otro día sin servicio es otro renglón ahí.

**Lo que empacar guarda, y dónde.** Empacar no cambia clientes, farmas,
pagos ni la configuración. Lo único que escribe en Firestore es el registro
del día de cada libreta (`packRuns`): quién la empezó, cuándo, cuántos van y
cuándo se terminó. El interruptor y el lugar donde se quedó se guardan en esa
computadora, y la etiqueta especial no guarda nada.

**En la etiqueta nunca se imprime una alergia.** Las alergias están en la
pantalla de empaque, en rojo, donde alguien las lee con la comida todavía
abierta. La etiqueta se cierra con la tapa y se va en una camioneta.

Por eso cada persona tiene **dos listas** en su ficha:

| | Dónde sale | Para qué |
|---|---|---|
| **No puede comer** | Pantalla de empaque y lista de clientes | Alergias. Nunca se imprime. |
| **Preferencias** | La etiqueta | Sin picante, sin cebolla. Lo que pidió. |

Antes eran una sola lista. Al separarlas, en *Ajustes → Empaque* aparece
**Copiar restricciones a preferencias**, que llena la lista nueva una sola vez
con lo que cada quien ya tenía. **Hay que revisarla después:** ningún programa
puede distinguir «sin picante» de «sin maní» en una lista escrita antes de que
la diferencia existiera, así que lo que de verdad sea una alergia hay que
quitarlo de preferencias a mano.

Y la **nota de hoy**: en la ficha de cualquier persona, *Nota de hoy* escribe
una línea que sale en su etiqueta en lugar de su nota de siempre, solo por hoy.
Lleva escrito el día para el que es, así que mañana desaparece sola — nadie
tiene que acordarse de borrarla.

#### Que la etiqueta salga sin preguntar nada

Un navegador no puede imprimir sin abrir su cuadro de diálogo; es a propósito.
La única forma de que la etiqueta salga sola es abrir Chrome con
**`--kiosk-printing`**, que manda todo directo a la impresora predeterminada.

En cada computadora de la cocina:

1. Pon la impresora de etiquetas como **predeterminada** de Windows, con papel
   de 100 × 50 mm.
2. Haz clic derecho en el acceso directo de Empaque → **Propiedades**, y al
   final del campo *Destino* agrega un espacio y `--kiosk-printing`.
3. Ciérrala y vuelve a abrirla desde ese acceso directo.

Sin esa bandera, cada envío abre un cuadro de diálogo que alguien tiene que
confirmar con las manos mojadas. Si eso pasa, o si la impresora se descompone,
se apaga todo desde *Empaque → Configurar → Imprimir las etiquetas solas*.

La dirección a la que lleva el QR se cambia en *Ajustes → Recibo impreso →
Dirección de la app del cliente*.

#### Instalar la app de empaque en las computadoras de la cocina

La cocina tiene su propia puerta — **`/empaque`** — con su propio icono, su
propio nombre y nada del panel adentro: abre directo en «¿Quién eres?» y, con
el PIN, en el menú de esa persona —sólo con lo que tiene permitido—:

- **Empacar**, arriba y de lado a lado: es lo que se hace todas las mañanas.
  A quien tiene libreta asignada lo lleva directo a ella, y lo dice: *Tu
  libreta: Claudia*.
- Debajo, dos columnas: *Nueva farma*, *Calendario semanal*, *Cantidad de
  pedidos* y *No puede comer*; *Organizar libreta*, *Nuevo cliente*, *Pausar o
  reactivar* y *Último día de pedido*.

**No puede comer** — escoges a la persona y ves lo que ya tiene, en rojo. Tocar
uno lo quita; para agregar, se escribe como se dice en la cocina —*No puerco*,
*No pollo*— y *Agregar* (o Enter). Abajo están las que ya se usan, para
agregarlas de un toque, y al escribir se quedan sólo las que se parecen. Si la
cocina ya escribe lo mismo de otra forma —*sin pollo*—, se guarda como ya se
escribe, para que el tablero cuente una sola línea; algo nuevo escrito sin
«no» se guarda con él: *res* queda *No res*. Antes de guardar se ve qué se
agrega y qué se quita. Es la misma lista que **No puede comer** en la ficha
del panel, la pantalla de empaque y el tablero de hoy — y, como siempre,
**nunca sale en la etiqueta**.

Cobrar, la caja y lo cobrado hoy no están: son del mostrador. La *Acción
rápida* del panel tiene también *No puede comer*, *Nueva farma* y *Nueva
ubicación*, en la fila de *Cambiar días* y *Cambiar periodo*: cinco por fila,
para que todo, con lo cobrado hoy, quepa en una pantalla de 768 de alto.

**Tablero de hoy** — el botón al lado del saludo. Es lo que dicen los dos
pizarrones de la pared, MEDIAS y COMPLETAS, pero contado por la computadora,
cliente por cliente, cada vez que se abre:

- Arriba, cuántas **medias**, cuántas **completas** y cuántas **comidas** en
  total, cada número con el nombre de su libreta al lado: «Libreta 1: 2».
  Se cuentan como en la cocina: **medias son todos** los que se empacan hoy
  —los de una comida y los de dos—, y **completas solo los de dos comidas** (o
  más). Quien lleva dos sale en los dos tableros, así que siempre hay más
  medias que completas.
- Debajo, el tablero de medias y el de completas, uno debajo del otro. Cada
  línea se lee sola, como en el pizarrón: **«Sin pollo · Libreta 1: 1 ·
  Libreta 2: 0 · Total 1»**. Ningún número aparece sin el nombre de su
  libreta, un cero se escribe 0, y cada libreta tiene un color en toda la
  pantalla (la 1 naranja, la 2 verde azulado).
- **Tocar una línea enseña quiénes son**, libreta por libreta — para que un
  número se pueda revisar y no solo creer.

Lo que no pueden comer sale de la ficha de cada persona: todo lo de *No puede
comer*, y lo de sus *Preferencias* que empieza con «sin» o «no» («doble
tortilla» no cuenta). «Sin pollo», «No Pollo» y «pollo» son la misma línea, con
acento o sin él, y cada persona cuenta una vez aunque lo tenga escrito en las
dos listas.

**El tablero cuenta a todos los que comen hoy, exacto.** Si alguien come hoy y
su ubicación no está en ninguna libreta, su comida **sí** entra en todas las
cuentas, en una columna roja **«Sin libreta»**, y arriba sale en rojo con su
nombre: así se cocina para esa persona aunque todavía nadie la empaque. (Antes
quedaba fuera de las cuentas y sólo se avisaba abajo: se cocinaba para el
tablero, el tablero se quedaba corto, y a mediodía faltaban comidas.) El total
de comidas es siempre lo que empacan las libretas más lo de «Sin libreta», ni
una más ni una menos.

Las columnas llevan el nombre de cada libreta. Si se prefiere ver ahí el
nombre de quien la empaca («Monse», «Clau»), basta con ponérselo a la libreta
en *Configurar → Nombre*. El tablero se actualiza solo si un cliente cambia
mientras está abierto, y no cambia nada: es para leer. Lo único que guarda es
**qué decía cuando alguien lo vio** —quién, a qué hora, y las comidas de cada
persona—, para que el menú avise si cambia después (ver *Avisos*).

#### Avisos: nadie se queda sin empacar

Lo que la cocina tiene que hacer sale en una **franja de colores** arriba del
menú, lo más urgente primero; tocarla abre **Avisos**, con un botón para cada
cosa. Le sale a todos, tengan o no permiso de arreglarlo: quien no puede, avisa.

- **Ubicación nueva de una farma que ya está en una libreta** (amarillo). Si la
  oficina da de alta a alguien en una casa que nadie metió en ninguna libreta,
  y el resto de esa farma está en una sola libreta, **se empaca ahí sola**,
  justo después de las otras casas de su farma, y en la pantalla de empaque
  sale con la marca *Ubicación nueva*. El aviso dice dónde quedó —«Georgia ·
  Casa 7 se empaca en Claudia, después de Casa 2»— con **Está bien ahí** (la
  deja escrita en ese lugar, sin mover nada) o **Cambiar de lugar** (abre
  *Organizar libreta* con ella encendida).
- **Ubicación en ninguna libreta** (rojo). Cuando no hay a dónde mandarla sola
  —una farma nueva que ninguna libreta tiene, o una farma repartida entre las
  dos libretas— nadie la empaca. Su comida sí está contada en el tablero, en
  «Sin libreta», y el aviso trae **Acomodar en Claudia / Acomodar en Lucía**,
  que abre esa libreta con la casa ya puesta para escoger su lugar. **Empacar**
  también pregunta antes de empezar: *Ver avisos* o *Empacar de todos modos*.
- **Gente sin farma** (rojo): ninguna libreta la puede empacar; la oficina le
  pone su farma en la ficha.
- **El tablero cambió** (azul). Si después de que alguien vio el tablero entra
  alguien nuevo, vuelve alguien o alguien se va a pausa, dice cuántas comidas
  más o menos y quiénes: «Cuando Lucía lo vio a las 9:12 eran 296 comidas; ahora
  son 299 (+3): +2 Nora, +1 Ciro». Se quita al volver a ver el tablero. Funciona
  en las dos computadoras: lo que se vio se guarda con las libretas.

La oficina también se entera: al dar de alta a alguien en *Acción rápida*, la
pantalla final dice en qué libreta se empaca, o que la cocina lo va a ver en
Avisos. **Empaque → Configurar** muestra los mismos avisos rojos y amarillos.

#### Novedades

El botón **Novedades**, al lado de *Tablero de hoy*, enseña lo que cambió entre
los clientes en la última semana, por día y lo más nuevo primero: **quién
entró**, **quién se fue a pausa** (y quién terminó solo por su último día),
**quién volvió**, quién ya no pide, y **a quién le toca su último día** hoy o
mañana. Lo de hoy dice cuántas comidas cambia hoy (*+2 comidas hoy*) y en qué
libreta se empaca, o que no está en ninguna. El número rojo del botón es lo
nuevo desde la última vez que se abrió en esa computadora.

#### La cocina sólo ve la cocina

En **`/empaque`** no existe ninguna pantalla del panel. Si algo la manda a
otra dirección —el botón de atrás, un enlace, `#/` escrito a mano, o
*Configurar el empaque*—, regresa a su menú (o al teclado del número si nadie
ha entrado). Antes, el botón de atrás podía abrir el *Inicio* del panel, con lo
que se debe y lo cobrado, en la computadora de la cocina.

Para que esas computadoras **no puedan abrir el panel ni escribiendo su
dirección**, entra en ellas con una cuenta **Solo cocina**:

1. En la consola de Firebase, **Authentication → Users → Add user**: un correo
   para la cocina (por ejemplo `cocina@tudominio.com`) y una contraseña.
2. En el panel, **Ajustes → Equipo → Agregar**, escoge **Solo cocina
   (Empaque)**, escribe ese correo y un nombre.
3. En cada computadora de la cocina: abre el panel (la dirección de siempre),
   **Ajustes → Cerrar sesión**; luego abre Empaque y entra con la cuenta de la
   cocina. (La pantalla de la cocina no tiene *Cerrar sesión* a propósito: un
   toque por error dejaría la cocina sin entrar a las seis de la mañana.)

Con esa cuenta, abrir el panel manda la computadora a Empaque. A alguien que
ya está en el equipo se le cambia tocándolo en la lista: *Panel completo* o
*Solo cocina*. Para volver a usar una de esas computadoras con otra cuenta,
cambia la de la cocina a *Panel completo* desde otra computadora, y en ella
abre el panel y *Cerrar sesión*. No hay reglas que pegar: es un campo más en `staff/{correo}`.
Es una cerca de la app, no de la base de datos: la cocina sigue leyendo y
escribiendo lo que sus propias pantallas necesitan.

En cada computadora, una sola vez:

1. Abre Chrome o Edge en `https://TUSITIO.netlify.app/empaque`.
2. Entra con la cuenta de la cocina. Queda entrada; no la vuelve a pedir.
3. En la barra de direcciones, a la derecha, toca el icono de instalar
   (⊕, o *Instalar El Águila · Empaque*) → **Instalar**.

Queda un acceso directo naranja con una caja. De ahí en adelante se abre con
doble clic, sin barra de direcciones y sin pestañas, directo en el teclado.

Al cerrar la ventana se olvida quién estaba, así que a la mañana siguiente
vuelve a preguntar. Dentro del mismo día el nombre se cambia tocándolo arriba a
la izquierda.

El panel se sigue instalando desde la dirección de siempre y no cambia en nada:
son dos accesos directos distintos, cada uno con su icono.

### El Programador: cambios que se hacen solos en su día

Para lo que un cliente pide *desde* otro día: «dos comidas desde el lunes»,
«me cambio a Casa 3 el 28», «sin pasta del 1 al 10», «pago el viernes». Se
escribe una vez, con su día, y ese día **se hace solo**: lo aplica la primera
computadora del equipo que se abra —la de la oficina o la de la cocina, a las
seis de la mañana—, o la que esté abierta cuando cambie el día. Nadie tiene que
acordarse, y está hecho antes de empacar.

Está en el menú de la izquierda del panel, **Programador** (sólo la oficina),
y en la ficha de cada cliente, en la tarjeta **Programado**. Al entrar enseña
lo que ya está programado:

- **Para revisar** — un recordatorio que llegó a su día, o algo que no se pudo
  hacer, con el porqué y *Intentar otra vez*.
- **Próximos** — todo lo que espera su día, por día, lo más cercano primero.
- **Aplicados, con fecha de regreso** — lo que tiene «hasta», y el día que
  regresa (*Regresarlo ya* lo regresa hoy).
- **Hechos** y **Cancelados** — quién lo programó, quién lo aplicó y qué pasó.

**Programar un cambio** son las mismas pantallas de Acción rápida, una pregunta
a la vez: **qué** → **de quién** → **el cambio** → **desde qué día** (en un
calendario) → **hasta cuándo** («Se queda así», o un último día) → **revisa** →
*Programar*. Se puede programar:

| Qué | Lo que hace ese día |
|---|---|
| Comidas al día | Le pone 1, 2 o 3 |
| Días que come | Su calendario semanal |
| Cambio de ubicación | A otra casa, u otra farma (con el horario de esa farma) |
| No puede comer | Agrega («No pasta») o quita («ya puede pollo») |
| Teléfono o notas | Sus datos |
| Pausar o reactivar | En pausa, activo, o ya no pide |
| Cliente nuevo | Ver abajo |
| Farma nueva | La da de alta con sus ubicaciones |
| Ubicación nueva | La agrega a una farma |
| Agregar deuda | Un cargo con su motivo, con fecha de ese día |
| Registrar un pago | El pago con su recibo, ese día, sin que nadie cobre: para dinero que llega solo, como un descuento de nómina |
| Corregir saldo | Lo deja en lo que se escriba, con su motivo |
| Recordatorio | Un aviso en Inicio ese día («dijo que paga $140 hoy») hasta que alguien toca *Hecho* |

**«Hasta»: regresa solo.** Los cambios de una persona pueden tener un último
día; al día siguiente regresa a como estaba —pero **sólo lo que nadie cambió a
mano mientras tanto**: si alguien le puso 3 comidas en medio, eso se respeta y
el Programador lo dice («No se regresó las comidas: alguien lo cambió antes»).
Una pausa del 26 al 30 queda anotada el 26 y la vuelta el 31 aunque la
computadora se abra tarde, así que la cuenta de cada quincena lo lee bien.

**Cliente nuevo que empieza otro día.** Se da de alta **hoy, en pausa**, con el
día que empieza: sale en Clientes como **«Empieza el 28»**, la cocina ya puede
acomodar su ubicación en Avisos, y su app dice «Empiezas el …». No se empaca ni
se cobra antes. Ese día se activa solo; si tiene «hasta», ese es su último día
y al siguiente queda en pausa como con *Hasta cuándo come*.

**Una sola vez, pase lo que pase.** Cada cambio se hace junto con su registro,
de una vez: dos computadoras que despiertan juntas no lo hacen dos veces, y una
que se apaga a la mitad no deja nada a medias. Sin internet, espera y lo
intenta otra vez a los pocos minutos. Antes de su día no cambia nada, y se
puede **cancelar** tocándolo en la lista.

**La cocina se entera.** En **Novedades** sale lo que viene en la semana
(«Mañana · Programado · Luis Peña pasa a 1 comida al día») y lo que se aplicó
hoy, con cuántas comidas cambia; si alguien va a empezar o a cambiarse a una
casa que no está en ninguna libreta, sale en **Avisos** antes de su día.

**Hay que pegar las reglas** (ver *Publicar las reglas*): el Programador guarda
lo suyo en un lugar nuevo de la base. Mientras no estén, su página dice
«Falta publicar las reglas del Programador» y el resto del sistema sigue igual.

### Movimientos: todo lo que pasó, con día y hora

En **Reportes**, debajo de las listas, está **Movimientos**: lo último que
pasó con los clientes y un botón **Ver todos los movimientos**. Ahí sale cada
cosa en su renglón, agrupada por día, con la hora, a quién le pasó, qué pasó
y quién lo hizo:

- **Pagos** (y pagos cancelados), **deudas** escritas a mano, saldos bajados y
  cuentas corregidas;
- **comidas y días**: «Comidas al día: 1 → 2», los días que come, platos extra;
- **notas** y la nota del día; **no puede comer** y preferencias;
- **ubicación** («Mucci · Casa 1 → Berry · Campo»), **datos** (nombre,
  teléfono, correo, cómo paga);
- **pausas** y el último día; **altas** y bajas; **mensajes** que escribió el
  cliente o que le escribió la oficina;
- lo que hizo el **Programador**, y las farmas, ubicaciones y precios.

Arriba se escoge el periodo (hoy, la semana, el mes, otras fechas) y el
**tipo**: tocar «Notas» deja sólo las notas, «Pagos» sólo los pagos; «Todo»
regresa a todo. La búsqueda encuentra por cliente, por palabra o por quién lo
hizo. Tocar un renglón abre el cliente, el recibo o la factura. Se imprime
tal como está filtrado.

**Desde cuándo.** Pagos, deudas, altas, pausas y mensajes salen también hacia
atrás, porque ya tenían su registro. Los cambios de comidas, notas, días,
ubicación y datos se anotan **a partir de esta versión**: lo de antes se
escribió encima y no quedó.

**Un movimiento nunca detiene el trabajo.** La línea se anota aparte, después
del cambio; si no se puede guardar, el cambio del cliente sí se guarda.

**Dos cosas que hacer una sola vez:**

1. **Pegar las reglas** (ver *Publicar las reglas*). Mientras no estén, la
   sección dice «falta pegar las reglas» y los cambios de comidas, notas y
   datos no se anotan.
2. **El índice de los mensajes.** La primera vez que abras Movimientos sale el
   botón **Crear el índice de mensajes en Firebase**: tócalo, confirma en la
   consola y espera unos minutos. Hasta entonces se ve todo menos los mensajes.

### Otras impresiones: los comentarios de los clientes

En **Reportes**, arriba a la derecha (junto a «¿Qué quieres ver?»), está el
botón chico **Otras impresiones**. Ahí está **Comentarios de los clientes**:
una lista para imprimir con la **nota** de cada cliente y su **nota de hoy**,
por rancho, en el orden de sus ubicaciones, y por nombre.

- Salen los que están comiendo y los que están **en pausa** (dice «En pausa»
  debajo del nombre). El interruptor **Incluir a los que ya no piden** agrega a
  los demás.
- Sólo los que tienen algo escrito; la nota de un día que ya pasó no sale.
- **No lleva** lo que no puede comer ni las preferencias: sólo los
  comentarios.
- Hoja tamaño carta; si son muchos, sigue en otra hoja con los títulos de las
  columnas otra vez. Sale en el idioma de la pantalla.

### Imprimir una libreta

En **Otras impresiones** también están **las libretas de hoy** (con sus
nombres, como en Empaque), cada una con sus personas, comidas y farmas. Tocar
una imprime esa libreta: farma por farma, ubicación por ubicación y cada
persona con cuántas comidas lleva, **en el mismo orden en que se empaca**
(sale del mismo cálculo que la pantalla de empaque). Sólo los que comen ese
día; sin precios ni dinero y sin lo que no puede comer. Va en dos columnas,
con un cuadrito para palomear a cada persona.

### Clientes activos y comidas al día, del periodo

En el reporte, **Clientes activos** y **Comidas al día** son ahora del
periodo: el **promedio de los días que se empacó**, sacado de lo que cada
libreta registró esa mañana (personas y comidas). El día de hoy no cuenta
mientras se empaca. Si el periodo no tiene días empacados todavía (por ejemplo
«Hoy») salen los de hoy según la lista de clientes; si es un periodo de antes
de que se empacara con el sistema, sale «—». La hoja impresa lo dice abajo
de los números.

### Versiones 83 a 85: repaso de diseño y correcciones

Un repaso de todo el sistema, pantalla por pantalla, en computadora, tableta
y teléfono. No cambia dónde está cada cosa: se ve más parejo y se corrigieron
los errores que salieron al revisarlo. Lo que **no** se tocó son las reglas de
cobro (qué se factura y cuándo).

**Cómo se ve**

- Todas las páginas van sobre el mismo fondo claro, con las tarjetas en
  blanco. Inicio abre con lo que hay por cobrar y su botón de **Cobrar**, los
  accesos en mosaico, y los avisos con el mismo formato que en Clientes.
- En computadora el botón principal de cada pantalla está en la barra de
  arriba, y las filas y los botones se resaltan al pasar el cursor.
- En teléfono y tableta la barra de arriba y la de abajo ya no se mueven: lo
  que se desliza es la página. El buscador se queda en su lugar (el de
  Clientes, que con sus filtros ocupa tres renglones, en el teléfono se va con
  la página para dejarle la pantalla a la lista), una conversación abre en el
  último mensaje con la caja para escribir a la vista, y cada pantalla se
  acuerda de dónde se quedó.
- En teléfono los textos largos bajan a un segundo renglón en vez de cortarse,
  los botones de la ficha ya no se salen de su tarjeta y la barra de abajo
  nombra sólo la pestaña en la que se está.

**En el mostrador y en la cocina**

- **Teclado de dinero.** El monto que ya viene puesto (lo que debe) aparece
  marcado y **se reemplaza al teclear**: antes los números se agregaban al
  final o no hacían nada, y se cobraba lo que debía en vez de lo que dio. Los
  números del teclado de la computadora también sirven, y Enter pasa al
  siguiente paso.
- **Doble clic.** Un doble clic ya no contesta la pregunta siguiente, no
  imprime dos etiquetas especiales, no pausa dos veces ni cierra el resultado
  antes de leerlo. Una hoja que se está cerrando ya no deja pasar el clic a lo
  que tiene debajo.
- **Pausar o reactivar** ya no guarda nada si se escoge lo que la persona ya
  es (antes eso cambiaba su historial y, con él, lo que se le facturaba).
- **Nuevo cliente** muestra, antes de confirmar, los días y el precio de su
  farma (por semana o por quincena), que es lo que de verdad se guarda.
- **Empacar.** Siguiente y Atrás se quedan siempre a la vista; después de
  reordenar la libreta abre desde arriba; la tarjeta «va en 3 de 5» ya no
  regresa a cero en otra computadora; quien no tiene permiso de empacar no
  puede abrir una libreta por su dirección. En **Organizar libreta**,
  acomodar una ya no le quita casas a la otra, y «Está bien ahí» deja la casa
  donde está.
- **Novedades** dice «+2 comidas» (no «−2») de alguien que empieza hoy, y el
  **Tablero de hoy** se dibuja aunque haya fallado algo que no usa.
- Una computadora que se queda abierta pasada la medianoche ya muestra lo
  cobrado del día nuevo.
- Mientras dice «Cobrando…» la hoja de cobro no se puede cerrar (cerrarla
  podía terminar en dos cobros), y el buscador ya no le quita el cursor a la
  caja del monto.

**Clientes y ranchos**

- **Fechas escritas con el teclado.** Las cajas de fecha ya no actúan a media
  fecha: «Otra fecha» del último día tiene su propio botón **Guardar esta
  fecha** (antes guardaba con el primer número del año y la persona quedaba en
  pausa al instante), y en los formularios el cursor ya no se sale de la caja.
- **Rancho elegido dentro del formulario.** Registrar desde Clientes y escoger
  ahí el rancho ya trae sus días, su horario, sus días de gracia, su plan y si
  paga por semana o quincena. Cambiar a alguien de rancho al editar trae el
  horario y la gracia del rancho nuevo.
- La primera factura y el primer recibo de alguien recién registrado ya llevan
  su rancho y su ubicación.
- **Reactivar antes de tiempo** a quien estaba registrado para empezar otro
  día lo hace empezar hoy, y su primera quincena sí se factura.
- Lo escrito en **No puede comer** o **Preferencias** sin tocar «Agregar» se
  guarda al guardar la ficha.
- El último día se compara con el día en que empezó (no con el día de pago) y
  el error se ve en su campo; no se puede guardar a alguien sin ningún día.
- El cuadro **Al corriente** cuenta lo mismo que su lista; buscar en Ranchos
  dice «12 de 15» cuando no caben todos; los nombres con acento o en
  minúsculas ya salen en su lugar del abecedario.
- Quien recibe un segundo último día queda en pausa solo también en una
  computadora que llevaba días abierta.
- **Programador:** dos cambios para la misma mañana se aplican en el orden en
  que se programaron; dos «Ubicación nueva» del mismo rancho el mismo día
  quedan las dos; «Intentar otra vez» funciona al momento.

**Dinero y reportes**

- Las facturas que escribe un cobro ya guardan sus comidas: la factura decía
  «Comidas de la quincena 0» y los reportes contaban de menos.
- El recibo de una cancelación y el de un pago traído del cuaderno ya no dicen
  «Al corriente» (ni lo imprimen): ese saldo nunca se calculó.
- **Cobranza** cuenta sólo lo que ya se debe (antes «Pendientes 1» sobre una
  lista vacía) y, después de **Emitir**, Clientes deja de ofrecer esas
  facturas.
- A quien paga por semana se le dice «1 semana», no «1 quincena».
- En Inicio, **Vencidos** cuenta a todos los atrasados, también a los que
  están en pausa.
- En Reportes, lo facturado por rancho y por día ya no incluye las deudas
  anotadas a mano (cuadra con «Se facturó»); sin internet dice «Sin conexión»
  en lugar de mostrar cifras incompletas.
- Una factura vieja sin fecha límite ya no deja congeladas las pantallas.

**Navegación y mensajes**

- La flecha de regreso ya no rebota entre dos pantallas, y al volver a
  Movimientos se conserva el filtro.
- En una conversación la caja conserva el cursor después de enviar, lo escrito
  sin enviar se guarda al salir y volver, y un mensaje sólo se marca como
  leído con la ventana al frente.
- Los buscadores no pierden el cursor cuando llega un cambio; abrir una
  conversación desde Mensajes es inmediato.
- Al entrar, un error ya no borra el correo ni la contraseña escritos.

La **84** corrige cuatro cosas que una segunda revisión encontró en la 83, el
mismo día: «Poner en pausa» y «Reactivar» dentro de *Editar cliente* no
guardaban si antes se había movido la caja de Estado; a quien le daban permiso
de empacar después de teclear su número no le abría ninguna libreta; Mensajes
no se dibujaba al volver con la flecha del navegador desde un buscador; y una
tecla del teclado de dinero tocada justo después de «Siguiente» se perdía.

La **85** es para el iPhone con el panel puesto en la pantalla de inicio:
quedaba una franja vacía debajo de la barra de abajo. El teléfono le da a la
página una altura a la que le falta lo que mide la barra de la hora; ahora se
mide esa diferencia (`--vh-short`, ver `css/base.css` y el script al inicio de
`index.html`) y el marco llega al borde. De paso, la barra de abajo dejó de ir
«flotando» sobre la página: es el último renglón del marco, y el botón
flotante ya no tapa la última fila de una lista.

### Versión 86: los cobros, caso por caso

Nueve casos en los que el sistema cobraba de más, de menos, o decía algo que
no iba a pasar. Ninguno cambia el precio de nadie ni reescribe lo ya
facturado: cambian qué se propone cobrar de aquí en adelante.

1. **Cada quincena, con el plan que tenía.** Una quincena se factura después
   de que termina. Si el plan cambiaba entre que cerró y que se facturó, se
   cobraba con el plan nuevo: quien comió una comida al día y pasó a dos la
   mañana siguiente pagaba esa quincena como de dos. Ahora cada cambio de plan
   (comidas al día, días, extras) se anota con el último día que valió
   (`planLog`), a mano o por el Programador, y cada quincena se cobra con el
   plan que tenía **en su último día**. Un cambio temporal de una quincena
   exacta se cobra a lo que fue.
2. **Cambiar el día de pago, o de semanal a quincenal, sin cobrar dos veces.**
   Al mover el ciclo, las quincenas nuevas caen encima de facturas hechas con
   las fechas viejas. El sistema ya no pregunta «¿hay una factura que empiece
   este día?» sino **qué días ya están facturados o pagados**:
   - ningún día: se cobra completa (lo de siempre);
   - todos: nada;
   - una quincena con una de sus dos semanas ya cobrada: **la otra semana, como
     semana** — es lo que deja un cambio entre semanal y quincenal;
   - un día de pago movido unos días: va a la quincena entera más cercana. Se
     cobra si más de la mitad está libre, y si no, no. El plan se vende
     completo y no hay precio por cuatro días; lo que un cambio así deja sin
     cobrar o cobra de más es menos de media quincena, y se arregla con una
     deuda a mano o con «Corregir saldo».
3. **Cancelar un pago de más** quita las facturas que escribió para quincenas
   futuras (ver *Cancelar un pago hecho por error*). Y una factura de una
   quincena que empezó **después del último día** de alguien ya no cuenta como
   deuda, ni en el panel ni en su app.
4. **Cancelar un pago que fijó el día de pago** regresa el día de pago.
5. **Saldo del cuaderno**: lo desmarcado queda anotado como pagado, y «nada
   pendiente» se puede guardar (ver *Traer a la gente del cuaderno*).
6. **La última quincena de alguien que se va**, pagada desde su último día, ya
   no se marca como «pago por adelantado» si después se le quita o se le mueve
   el último día porque se quedó. El pago lleva la marca (`final`), y
   «Corregir» no lo mueve.
7. **Farmas con «Mismo día» (0 días de gracia)**: la fecha límite nunca es
   antes del día de cobro. Antes, la quincena aparecía «Vencida · venció ayer»
   la misma mañana en que su gente venía a pagarla. Las facturas ya escritas
   se leen con la regla nueva sin tocarlas.
8. **Quien empieza a media quincena** no paga esa quincena como quincena (el
   plan se vende completo): ni la revisión de quincenas sin facturar ni la
   caja se la piden. Su ficha, el formulario de alta y su app ahora dicen cuál
   es **la primera que sí paga** y qué día, en vez de mostrarle la que está en
   curso con su precio completo. Si la cocina quiere cobrar esos primeros
   días, es una deuda a mano — o, para quien entró en los primeros tres días,
   cobrarle con **«Fijar su quincena con este pago»**, que es una decisión de
   quien cobra y no algo que el sistema dé por hecho.
9. **Cambios de estado que el sistema sólo suponía.** Para saber si una
   quincena le tocaba a alguien se leen sus pausas, y del primer cambio
   anotado el sistema suponía que *antes* estaba al revés. Dos cosas lo hacían
   fallar: confirmar «Sigue» en alguien ya activo se anotaba como cambio (y
   todo lo anterior contaba como pausa, sin cobrarse), y alguien en pausa de
   tiempo atrás marcado «Ya no pide» contaba como activo hasta ese día (y se
   le proponían cuatro quincenas). Desde ahora cada cambio guarda **cómo
   estaba antes** (`was`). Para los ya anotados, en **Clientes** sale el aviso
   **Cambios de estado por revisar** sólo con las personas a las que eso les
   está moviendo un cobro hoy: dice qué supuso el sistema y qué quincenas
   deja de cobrar o propone, y tú contestas «Ya estaba activo» o «Estaba en
   pausa». Sólo se anota eso; no cambia su estado ni ninguna factura. La
   lista la arma la misma revisión de quincenas sin facturar, con las facturas
   en la mano, así que quien pagó por adelantado no sale por error. Un caso
   aparte: una quincena que se dejó sin cobrar y después se pagó otra queda
   detrás de su «pagado hasta» y ya no sale sola. Ésa se muestra también, y
   al contestar «Ya estaba activo» el panel **pregunta** si la facturas en ese
   momento; sin un sí no escribe ninguna factura. Esa factura nace con su
   fecha límite contada **desde hoy**, no desde una quincena que terminó hace
   semanas. Cada respuesta se da una sola vez (una segunda, desde otra
   computadora o con un doble toque, se rechaza y lo dice), la tarjeta se
   queda en su lugar diciendo qué se anotó, y mientras no se haya facturado
   nada se puede **Deshacer** ahí mismo.

De paso: después de un cambio de semanal a quincenal, un pago podía caer dos
veces en la misma factura y perder una parte, y el dinero de más ahora va
primero a lo ya facturado de la quincena en curso; las cajas de fecha de
Cobrar, Registrar un pago anterior y Saldo del cuaderno ya no toman un año a
medio escribir; la revisión de quincenas sin facturar hace una sola lectura
en vez de una por fecha; y **«Emitir las facturas» vuelve a calcular la lista
en ese momento**: si cambió desde que se abrió Clientes (un pago, un día de
pago movido, un saldo traído del cuaderno), no emite nada y la muestra otra
vez. «Lo que se debe hoy» en Reportes usa la misma regla que el resto.

Tres reglas más que salieron al revisar todo esto:

- **Un solo «día de pago» en todas las pantallas.** La ficha, la lista de
  Clientes, la caja y el formulario de Editar leen la misma cuenta
  (`payingPeriod`): la quincena en curso, o —para quien empezó con ella ya
  corriendo o todavía no empieza— la primera que sí paga.
- **Una factura vieja sin fecha límite** se debe, pero nunca cuenta como
  vencida: dice «Sin fecha límite», no entra en «Recordar a todos» y su app
  no le pone cuenta regresiva. (Leída como fecha, la casilla vacía era el año
  1900, y decía «venció hace 46 mil días».)
- **Un doble clic en un botón que abre una hoja** ya no la cierra: el segundo
  clic caía en el fondo oscuro y la hoja desaparecía antes de verse.

### Versión 87: Entregas, la app de los repartidores

Después de empacar, dos personas salen a repartir, cada una con su libreta.
**Entregas** es una app aparte para sus teléfonos:

```
https://<tu-dominio>/entregas
```

Se abre en el navegador del teléfono y se instala con **Agregar a pantalla de
inicio**. Tiene su propio icono y su propio código (`entregas.html`,
`js/entregas/`): no carga nada del panel y ninguna de sus pantallas tiene un
enlace hacia la oficina.

**Por qué coordenadas.** Las direcciones de las farmas no sirven en un mapa
(«la casa blanca después del segundo invernadero»). Así que de cada ubicación
se guarda **el punto** —latitud y longitud— tomado con el teléfono, parado
ahí. Con los puntos se arma la ruta, se calcula el mejor orden y el mapa del
teléfono lleva al repartidor a la puerta.

#### Ponerla en marcha (una sola vez)

1. **Publica las reglas nuevas** (paso 13). En el panel, **Entregas** te lo
   pide con un botón **Copiar las reglas** para pegarlas en Firebase. Sin
   esto los teléfonos de los repartidores no pueden entrar.
2. **Activa cada teléfono**: panel → **Entregas → Teléfonos → Activar un
   teléfono**. Te da un código (`K7M2-X9QD`), un enlace y un QR. En el
   teléfono: abre la dirección, instálala y escribe el código dentro de la
   app. Se hace una vez; ese teléfono queda como teléfono de entregas.
3. **Di quién entrega**: panel → **Entregas → Repartidores**. Cada persona
   usa **su PIN de la cocina**; aquí se le asigna **su libreta** y, si quieres,
   el permiso de **armar y cambiar la ruta**. También se puede crear a
   alguien que sólo entrega.

Si la cuenta del teléfono no se pudo crear sola, la misma pantalla muestra
el correo y la contraseña exactos para crearla a mano en Firebase →
Authentication.

#### Armar la ruta (se hace una vez por libreta)

Con una cuenta de la oficina —o con un repartidor que tenga el permiso—:

1. Abre la app y toca **Armar la ruta** en la libreta.
2. En la cocina, antes de salir: **Guardar aquí** (el punto de salida).
3. En cada parada: toca la ubicación en la que estás y **Guardar este punto**.
   La pantalla muestra la precisión del GPS (±8 m) mientras mejora; tú decides
   cuándo guardar. El orden en que las guardas es el orden del recorrido.
4. ¿Una farma o una ubicación que no estaba en la lista? **Otra parada**: se
   escoge la farma (o se da de alta con su nombre) y se guarda su punto. Queda
   en la ruta y en el panel, para completarle los datos y ponerla en su
   libreta.
5. **Terminar el recorrido** → *Sí: guardarlo como el orden de la ruta*.

Todo se guarda primero en el teléfono, así que funciona sin señal y sube solo
cuando la hay.

#### El mejor orden

En **Ver la ruta** (en el teléfono o en el panel → Entregas → Rutas) está el
dibujo de las paradas y el botón **Buscar el mejor orden**. Calcula el
recorrido más corto que sale de la cocina, pasa por todas las paradas y
regresa (o no, según el interruptor), y dice cuánto ahorra: «23.4 km · 30 min
en vez de 27 km · 35 min». Si conviene, **Usar este orden**. También se puede
arrastrar cada parada a mano, y volver al orden en que se recorrió.

- Hasta 13 paradas el resultado es el mejor posible, exacto; con más, uno muy
  cercano.
- Las distancias son **en línea recta, estimadas** (alargadas un poco por la
  cuadrícula de los caminos), y la pantalla lo dice. En la versión 87 se
  pedían por carretera a un servidor público de rutas (OSRM); ese servidor es
  sólo para uso no comercial, así que desde la versión 88 ya no se le pide
  nada: ninguna coordenada sale del teléfono hacia un servicio de rutas.

#### Entregar (todos los días)

El repartidor abre la app, escribe **su PIN** y ve **su libreta y ninguna
otra**. **Entregar** es un mapa con la parada en turno debajo (ver *Versión
88*): la siguiente parada con lo que lleva —bolsas, personas, comidas—, tal
como lo contó la cocina esa mañana, y un botón grande, **Confirmar entrega**,
que la marca con la hora y dónde estaba el teléfono y pasa sola a la que
sigue. Una parada **sin punto** lo dice, y quien llegue lo guarda ahí mismo.
Las ubicaciones donde hoy no come nadie no son parada.

Lo que lleva cada parada lo publica sola cualquier computadora del equipo que
esté abierta (el panel o la cocina), con la misma cuenta que usa el empaque.

#### Lo que ve la oficina

Panel → **Entregas**: por libreta, si ya salió, cuántas paradas van, a qué
hora se marcó cada una y a cuántos metros del punto; las rutas y sus puntos
(se puede borrar uno mal tomado); los teléfonos y los repartidores. Cada punto
guardado, corregido o borrado queda en **Movimientos**, con quién y cuándo.

#### Qué puede ver un teléfono de entregas

La separación está en la base de datos (`firestore.rules`), no en los botones:

| Puede | No puede |
|---|---|
| Leer las farmas y sus ubicaciones (con el contacto de la farma) | Leer clientes, saldos, facturas, recibos, mensajes, reportes |
| Leer las libretas, la ruta y la entrega del día | Leer el equipo, los usuarios de la cocina ni sus PIN |
| Guardar el punto de una ubicación | Cambiar el nombre, el teléfono o los días de una farma |
| Agregar una ubicación, o una farma nueva con su nombre | Borrar o renombrar ubicaciones |
| Marcar paradas y guardar la ruta | Cambiar lo que contó la cocina |
| Leer la **nota de la oficina** de quien come hoy en cada parada (su nombre y la nota, nada más de su ficha) | Cambiar esa nota, o leer la de alguien que hoy no come |
| Escribir y leer las **notas rápidas** de cada parada, y el camino que recorrió | Borrar un camino ya aprendido |
| Leer la **clave del mapa** de la cocina (versión 90), si tiene una | Cambiarla |
| | Abrir el panel o la cocina: su cuenta ve «Sin acceso» |

Quitar un teléfono de la lista lo corta en cuanto tiene señal.

Dos cosas para saber: el **PIN** decide qué libreta muestra la app y con qué
nombre queda lo que se hace; es una identificación entre gente del equipo, no
una contraseña (la barrera real es la de arriba, entre cualquier teléfono de
entregas y la oficina). Y en **iPhone** la app instalada no comparte sesión
con Safari: primero se instala y luego se escribe el código dentro de ella.

### Versión 88: Entregar con mapa, notas rápidas y la nota de la oficina

**Entregar** ahora es un mapa, con la parada en turno debajo. *Ver la ruta* y
*Armar la ruta* no cambian.

```
┌──────────────────────────┐
│   mapa: las calles, las  │   la camioneta (punto azul), las paradas de hoy
│   paradas numeradas, el  │   con su número, la que sigue en naranja, las
│   camino y la camioneta  │   entregadas en verde, la cocina (C)
├──────────────────────────┤
│ SIGUIENTE PARADA · 2 de 8        1.2 km · 3 min
│ Mucci Farms
│ Casa 2
│ [2 bolsas] 6 personas · 7 comidas
│ Nota de la oficina …             (con candado: no se cambia desde el teléfono)
│ Nota rápida …                    (la escriben los repartidores)
│ [      ✓ Confirmar entrega      ]   ← el botón grande
│ [ Nota rápida ]  [ Google Maps ]
└──────────────────────────┘
```

- **Confirmar entrega** anota la parada (hora, quién, dónde estaba el
  teléfono) y **pasa sola a la siguiente**; el mapa se mueve a mostrarla.
  Arriba queda unos segundos «Entregado: … · Deshacer».
- **Al llegar** al punto guardado dice **Llegaste**.
- **Sin querer:** el botón descansa un segundo después de confirmar (un doble
  toque no confirma la siguiente), y si se confirma a más de 400 m de la
  parada pregunta primero.
- **La salida se anota sola**: cuando el teléfono del repartidor se aleja de
  la cocina, queda la hora de salida; no hay botón de «empezar».
- **Todo lo demás** está en el botón de arriba a la derecha (**Todas las
  paradas**): la lista completa, ir a una parada fuera de orden, deshacer,
  guardar o corregir una ubicación, agregar una farma o ubicación nueva,
  terminar con paradas pendientes. Tocar un número en el mapa abre esa parada.
- **Google Maps** abre el mapa del teléfono hacia esa parada, con voz.
- La pantalla **se queda encendida** mientras el mapa está abierto (donde el
  teléfono lo permite).

#### El camino en el mapa: el que recorrió la camioneta

Ningún mapa conoce el camino que rodea el segundo invernadero. La camioneta
sí, al día siguiente de haberlo recorrido. Mientras se entrega, el teléfono
guarda el rastro de por dónde vino desde la parada anterior; al confirmar la
siguiente, ese rastro **es** el camino entre las dos, y queda guardado para
todos los teléfonos y todas las mañanas (`roadLegs`).

- **La primera vez** que se recorre un tramo, el mapa muestra una guía recta
  punteada hacia la parada y la distancia dice «≈» (estimada).
- **Desde la segunda**, el tramo sale con su línea continua, con la distancia
  y los minutos que faltan por ese camino. Sirve en los dos sentidos.
- Sólo se guarda un rastro confiable: que empiece y termine donde debe, sin
  huecos y de un largo razonable. Con la app en segundo plano (otra app en
  la pantalla, el teléfono bloqueado) no hay lecturas y ese tramo se aprende
  otro día. Si alguien encuentra un camino claramente más corto, reemplaza
  al anterior. Si se corrige el punto de una parada, su camino se vuelve a
  aprender.
- No se le pide nada a ningún servicio de rutas: la línea es por donde pasó
  la camioneta, y se queda en la base de datos de la cocina. (Desde la
  versión 90, si la cocina pone una clave de Esri, los tramos que nadie ha
  recorrido se le piden a Esri: ver más abajo.)

#### El mapa de calles

Las calles son las de **OpenStreetMap** (sus «teselas»), sin cuenta ni clave.
Sus condiciones permiten un uso pequeño como éste y se cumplen: el crédito
«© OpenStreetMap» está siempre visible, cada cuadro de mapa que ya se vio se
guarda en el teléfono en vez de pedirse otra vez (por eso la ruta de todos
los días se ve también donde no hay señal), y nunca se descarga mapa por
adelantado. No prometen disponibilidad: si un día no contestan, se ven los
puntos, los caminos aprendidos y la camioneta sobre fondo gris, y se entrega
igual. Un cuadro que no llega —en un camino que nadie había visto tan de
cerca sus servidores lo dibujan en el momento, y mientras tanto contestan
«no encontrado»— se vuelve a pedir solo a los pocos segundos y una vez más
después; no se insiste más que eso (versión 89). El programa del mapa (Leaflet) está dentro del repositorio
(`js/vendor/leaflet`), no se carga de otro sitio. (Desde la versión 93 este es «el mapa de antes»: el que usan
los teléfonos que no pueden con el que gira, y el que entra solo cuando aquel falta.)

No hay vista de satélite ni indicaciones giro a giro propias: las dos piden
una cuenta con un proveedor de mapas, y esa decisión es de la cocina. (La
vista de satélite llegó en la versión 90, con una clave propia de la cocina:
ver más abajo.)

#### Las dos notas de una parada

- **Nota rápida** (amarilla): la escriben los repartidores para ellos mismos
  —«portón azul, tocar el claxon»—. Una por parada, la ve cualquier teléfono
  de entregas y también la oficina (Entregas → Rutas → la parada), que
  puede escribirla o cambiarla. Dice quién la escribió.
- **Nota de la oficina** (gris, con candado): son las **Notas** de la ficha
  del cliente, y su nota del día si es de hoy. Si alguien pasa a la tienda a
  dejar una instrucción, se escribe en su ficha como siempre y aparece en la
  parada donde come, con su nombre. **Desde el teléfono no se puede
  cambiar**: lo impide la base de datos, no sólo la pantalla.

  El teléfono no lee fichas de clientes. La nota viaja con el conteo del día
  (`deliveryDays.notes`), que publica sola cualquier computadora del equipo
  abierta: sólo de quien come hoy, sólo si tiene nota, y de cada quien sólo
  el nombre y la nota. Lo que alguien **no puede comer** no viaja nunca.

#### Para que funcione

**Hay que publicar las reglas otra vez** (paso 13): las notas rápidas y los
caminos aprendidos son colecciones nuevas. En el panel, **Entregas** lo
avisa con el botón **Copiar las reglas**. Sin publicarlas, el mapa, las
rutas, las entregas y la nota de la oficina funcionan igual; sólo no se
guardan las notas rápidas ni los caminos (el mapa se queda en guías rectas).

### Versión 90: vista de satélite y caminos por carretera, con una clave de Esri

**Opcional.** Sin clave, nada de esta sección existe: el mapa es el de la
versión 89 —calles de OpenStreetMap y los caminos que las camionetas
aprendieron— y a nadie se le pide nada. Con una clave propia de la cocina con
**Esri** (ArcGIS Location Platform) hay tres cosas más:

- **Vista de satélite.** En el mapa de *Entregar* aparece un interruptor
  **Satélite / Calles**: el invernadero, la entrada y el patio como se ven
  desde arriba. Cada teléfono recuerda cuál estaba usando. Si la imagen no
  carga (sin señal, o la clave ya no sirve), vuelven las calles solas y lo
  dice.
- **El camino desde el primer día.** Un tramo que ninguna camioneta ha
  recorrido todavía ya no es una guía punteada: el teléfono le pide a Esri el
  recorrido del día —entero, en **una** sola pregunta— y lo dibuja con sus
  kilómetros y minutos. Un camino que una camioneta sí recorrió sigue
  teniendo prioridad: es el que trae la entrada de la farma, que ningún mapa
  conoce.
- **«Buscar el mejor orden», por carretera.** Mide de verdad el recorrido
  como está y el que la aritmética propone; con lo que esos dos recorridos
  enseñan de los caminos vuelve a calcular, y mide otra vez. A las pocas
  vueltas propone un orden cuyo recorrido entero se midió por carretera, y la
  pantalla dice cuál fue el caso: *por carretera*, *por carretera, con tramos
  estimados*, o *en línea recta, estimado*.

#### ¿Puede cobrar? No, mientras no se le dé permiso

Leído en sus propias páginas y en su contrato (diciembre de 2026):

- Crear la cuenta es gratis y empieza con el modo de pago (**pay-as-you-go**)
  **apagado**. Sólo se enciende agregando una tarjeta y activándolo a mano.
- Apagado, cada servicio tiene una cuota gratis que se renueva cada mes: 2
  millones de cuadros de mapa (el satélite incluido) y 20 000 rutas. Si un
  mes se acaba, ese servicio **se detiene hasta el mes siguiente**; no hay
  factura. La app vuelve sola a las calles y a los caminos aprendidos.
- Lo que la app pide cabe de sobra: una ruta por teléfono por día (una ruta
  es un recorrido completo, tenga las paradas que tenga), unas cuantas por
  cada «Buscar el mejor orden», y los cuadros de satélite que alguien mira.
  Hay además un tope propio de 40 preguntas por aparato por día, para que ni
  un error de esta app pueda gastarse la cuota. (Desde la versión 97 el tope
  es de 60, y a la ruta del día se suman unas pocas preguntas más cuando un
  tramo no tiene camino o la camioneta va por otro lado: ver esa versión.)
- **Nunca** se usan sus servicios de «mejor orden» ni su tabla de distancias:
  no tienen cuota gratis y sólo funcionan con el modo de pago encendido. Cada
  pregunta sale con `findBestSequence=false`, y la clave se crea sin ese
  permiso.
- Lo que sí puede cambiar: Esri dice que las cuotas gratis «pueden cambiar»;
  la clave dura **un año como mucho** (el panel avisa tres semanas antes); y
  la cuenta se cierra si pasa un año sin usarse.

#### Poner la clave

Panel → **Entregas → Mapa: satélite y caminos → Poner la clave de Esri**. Ahí
mismo están los pasos, con la dirección exacta que hay que escribir en
«Referrers». En resumen: cuenta gratis en location.arcgis.com, **sin tarjeta**;
*My portal → Content → New item → Developer credentials → API key
credentials*; *Public application*; privilegios sólo **Basemap styles
service**, **Static basemap tiles** y **Routing**; vencimiento a un año;
«Referrers» con la dirección del sitio. La clave se pega en el panel —nunca
en un mensaje ni en el código— y **Probar y guardar** dice qué quedó listo.

#### Qué se le envía a Esri, y qué se guarda de lo suyo

- Se le piden cuadros de la imagen de satélite, y «el camino por estos
  puntos, en este orden»: las **coordenadas** de la cocina y de las paradas.
  Ni nombres de farmas, ni personas, ni pedidos. (Desde la versión 97,
  también la posición de la camioneta cuando se pide el camino desde donde
  está; ese camino no se guarda en ningún lado.)
- Su contrato dice que lo que devuelve una pregunta es para quien la hizo.
  Por eso un camino pedido a Esri se queda **en el teléfono que lo pidió**
  (unos 60 días) y nunca se escribe en la base de datos para los demás; cada
  teléfono pregunta por el suyo. Lo que sí se comparte es lo propio: el
  camino que una camioneta aprendió recorriéndolo (`roadLegs`). De un
  «Buscar el mejor orden» medido por carretera queda en la base de datos
  sólo el resultado —el orden elegido y sus dos totales—, no los caminos.
- Los cuadros de satélite no los guarda la app: su contrato permite lo que
  permitan sus propias cabeceras de caché, y eso lo hace el navegador solo.
  El service worker no toca sus direcciones. Por eso **sin señal no hay
  satélite**; las calles ya vistas, sí.
- Donde hay algo suyo en pantalla sale su crédito («Powered by Esri» y, en
  el satélite, de quién es la imagen).

#### Dónde vive la clave

En `routes/maps`: lo escribe la oficina, lo leen los teléfonos de entregas, y
un cliente de la cocina no puede leer nada de `routes`. Es una clave que
viaja a cada teléfono que la usa, así que no la protege el secreto sino para
qué sirve: sólo desde la dirección de este sitio, sólo para mapas y rutas
simples, en una cuenta que no puede cobrar. Con las reglas ya publicadas
funciona tal cual; la próxima vez que se publiquen, además, un teléfono deja
de poder escribir en ese documento (hoy sólo podría vaciarlo, no cambiar la
clave).

#### En iPhone

Los teléfonos de los repartidores son iPhone, y ahí cambian dos cosas: el
botón chico de la parada abre **Mapas** de Apple (que todo iPhone trae; el de
Google está en la hoja de la parada), y «Este teléfono» recuerda cómo
instalar la app —Compartir → *Agregar a inicio*—, porque un iPhone le borra
lo guardado a una página de Safari que pasa una semana sin abrirse, y a una
app instalada no.

#### Qué falta comprobar

Todo lo de esta versión está probado contra un proveedor **simulado** que
contesta como dice la documentación de Esri (`tests/esri-fake.mjs`), y contra
sus servidores reales sólo sin clave (contestan «Token Required», como se
esperaba). Con una clave de verdad hay que confirmar tres cosas: que el
satélite carga, que el camino sale cortado en sus tramos, y que su tablero
cuenta una ruta por pregunta.

### Versión 91: Entregas con cara nueva

Un repaso de diseño de la app de los repartidores. **No cambia lo que hace
ninguna pantalla** —«Armar la ruta» y «Ver la ruta» funcionan igual, y
*Entregar* sigue siendo el mapa, una parada y un botón—; cambia cómo se ve, y
qué tan fácil es de leer y de tocar desde el asiento de la camioneta.

- **Una sola idea de arriba abajo.** El gris oscuro de la barra baja por la
  pantalla donde se saluda o se pregunta quién es —la puerta, el teclado, el
  inicio— y lo que hay que hacer sube sobre su borde en una tarjeta blanca.
  Las tarjetas se separan del fondo con una sombra suave, ya no con una raya.
  El naranja queda para lo que se toca y para la parada en turno: en el mapa,
  en el panel de abajo y en la lista del día.
- **Al abrir.** El instante antes de que la app dibuje su primera pantalla ya
  no es una página en blanco: es su nombre sobre su propio fondo oscuro, y el
  teléfono usa ese mismo color al lanzarla.
- **El teclado del PIN.** La pregunta arriba, grande; las teclas abajo, donde
  está el pulgar, más grandes, y sin moverse de lugar cuando sale un aviso.
- **El inicio.** El saludo y el día; la libreta en una tarjeta con sus tres
  cifras grandes —paradas, bolsas, comidas— y **un** botón grande: *Entregar*,
  o lo que toque. Debajo, para quien entrega, **«Hoy, en este orden»**: la
  mañana parada por parada, con las bolsas de cada una —contra eso se carga la
  camioneta— y, ya en camino, cuáles van entregadas y a qué hora. Es para
  leer: no tiene botones ni lleva a ningún lado. La oficina, que ve las dos
  libretas, ve una tarjeta por libreta y no esa lista.
- **Entregar.** Arriba del panel va el día en pedazos, uno por parada: verdes
  los entregados, naranja el que toca. La parada trae su número en un círculo
  naranja igual al que tiene en el mapa. Las bolsas, con su icono, siguen
  siendo lo primero. Al confirmar, la parada siguiente *entra* —se nota que
  el panel avanzó solo— y, al llegar a la puerta, el botón grande respira
  despacio.
- **El botón grande nunca se va de la pantalla.** El panel tiene ahora dos
  partes: lo que se lee y lo que se toca. En un teléfono chico, o en una
  parada con nota de la oficina y nota rápida, lo que se desliza es lo que se
  lee; *Confirmar entrega* y los dos botones chicos se quedan donde está el
  pulgar.
- **«Paradas».** El botón de la lista de todas las paradas, arriba a la
  derecha, ahora dice qué es además de mostrar el icono.
- **Poco movimiento.** Una pantalla nueva entra con un movimiento corto, una
  sola vez; a quien le pidió a su teléfono reducir el movimiento no se le
  mueve nada.

Revisado pantalla por pantalla a 390×844 y a 375×667 (un iPhone chico). Las
pruebas de punta a punta comprueban lo que importa de la forma, no sólo del
texto: que el teclado tiene doce teclas del tamaño de un pulgar y no se
mueven con el aviso, que el número de la parada es el mismo —y del mismo
color— que su marca en el mapa, que los pedazos del día avanzan al confirmar,
que en un teléfono de 360×470 el botón grande y los dos chicos quedan enteros
y en pantalla aunque la nota haya que deslizarla, y que la lista del día no
tiene nada que se pueda tocar.

### Versión 92: el mapa sigue a la camioneta, y el crédito de Esri en chico

**El mapa de *Entregar* se porta como el de un coche.**

- **Abre mostrando el camino**: la camioneta y la parada en turno, juntas en
  la pantalla. Es la pregunta de quien está parado en la cocina, o en una
  puerta que acaba de entregar: ¿dónde queda la siguiente?
- **En cuanto la camioneta se mueve, el mapa se va con ella**: de cerca, las
  calles pasando por debajo y la camioneta quieta en la pantalla, un poco
  atrás del centro para que se vea más camino por delante que por detrás. Se
  da cuenta sola: va a paso de manejar (unos 9 km/h), o ya se alejó 40 m de
  donde estaba parada.
- **La camioneta ya no salta** de una lectura del GPS a la siguiente: se
  desliza. Manejando es una flecha que apunta hacia donde va; parada frente a
  la puerta vuelve a ser un punto, y el número de la parada se lee debajo.
- **Qué tan cerca**: muy cerca en un patio y al acercarse a la puerta (350 m);
  un poco más lejos a velocidad de carretera. No cambia de opinión en cada
  alto: cada cambio es otro juego de cuadros que pedir.
- **Al confirmar una parada** el mapa muestra primero dónde queda la que
  sigue, como antes, y vuelve a seguir a la camioneta en cuanto arranca.
- **«Centrar»**: si alguien mueve el mapa con la mano, se queda donde lo
  dejaron y aparece ese botón; al tocarlo, el mapa vuelve a la camioneta.
- **El camino completo**: mientras el mapa sigue a la camioneta hay un botón
  redondo que muestra la camioneta y la parada juntas. Se queda así, aunque
  la camioneta avance, hasta tocar «Centrar».

**El norte sigue arriba**: el mapa no gira hacia donde va la camioneta como
el de Google. Las calles son imágenes con los nombres pintados y, girado, la
mitad quedarían de cabeza; hacerlo bien pide otro motor de mapa (dibujado en
el teléfono, no en imágenes), que es un trabajo aparte.

**El crédito de Esri ya no es un renglón largo.** Es una etiqueta chica en la
esquina —**Esri ⓘ**— y, al tocarla, dice lo que ellos piden: «Powered by
Esri» y de quién son las imágenes. Se cierra sola. Quitarlo del todo no se
puede: es condición para usar su mapa, y sus reglas
(developers.arcgis.com/documentation/esri-and-data-attribution, pestaña
*Interactive maps*) dicen cuánto se puede achicar:

- «Powered by Esri»: *"The text must be clearly displayed on the map,
  application, or in a window that is accessible from a menu or button."*
- Las fuentes de las imágenes: *"Provide an expandable UI to display all
  names when they can not be displayed on small screens."* Entre sus ejemplos
  aceptados está el crédito plegado y el que se abre en un recuadro.

El de **OpenStreetMap** sigue entero y siempre a la vista cuando el mapa es el
de calles: sus condiciones piden justo eso (*"Do not hide attribution beneath
UI, behind toggles, or off-screen"*).

**Datos del celular.** Seguir a la camioneta de cerca pide más cuadros de
mapa que antes. Los de calles pesan poco (unos 4 a 7 KB cada uno, medidos) y
el teléfono los guarda una semana: el segundo día casi no se pide nada. Los
de satélite pesan más y no se guardan —así lo piden sus condiciones—, así que
con la vista de satélite siempre encendida un teléfono gasta más datos; para
manejar, las calles; el satélite, para ver el patio al llegar.

Probado con un recorrido simulado a paso de camioneta —una lectura por
segundo, como las da un teléfono— midiendo cuadro por cuadro: la camioneta se
mantiene en su lugar de la pantalla con medio píxel de diferencia y el mapa
avanza sin saltos. En un iPhone de verdad falta verlo.

### Versión 93: el mapa gira con la camioneta, como el de un coche

**Manejando, el mapa de *Entregar* mira hacia donde va la camioneta.**

- **Sobre la camioneta**, el mapa gira con ella y se inclina hacia atrás: la
  camioneta queda abajo en la pantalla, apuntando hacia arriba, y el camino
  que viene llena el resto. Los nombres de las calles siguen derechos, vaya
  hacia donde vaya.
- **Parada** —un alto, un portón— el mapa se queda mirando hacia donde venía;
  no regresa al norte ni da vueltas con las dudas del GPS.
- **Enmarcado** —al abrir, al confirmar una parada, al pedir el camino
  completo— sigue siendo norte arriba y visto desde arriba: la camioneta y la
  parada juntas, como siempre.
- **La brújula** (botón redondo, arriba a la derecha): la aguja roja dice
  dónde queda el norte. Tocándola mientras se maneja, el mapa se queda con el
  **norte arriba** y plano —para quien lee mejor un mapa así—, y el botón
  queda marcado en azul; tocándola otra vez vuelve a girar. El teléfono se
  acuerda de cuál se escogió. Fuera de la camioneta (después de mover el mapa
  con la mano) la brújula sólo lo endereza.
- **Con dos dedos** se acerca, se aleja y se gira a mano; «Centrar» lo regresa
  a la camioneta, igual que antes.
- **El satélite ahora trae los nombres de las calles** encima de la foto.
- «Ver la ruta» y «Armar la ruta» no cambian.

**Cómo está hecho.** Hasta la versión 92 las calles eran *imágenes* con los
nombres pintados: girado, la mitad quedarían de cabeza. Ahora, en los
teléfonos que pueden, el mapa recibe las **formas** de las calles y las
dibuja el propio teléfono (MapLibre GL JS 6.22.0, licencia BSD, guardado en
`js/vendor/maplibre`: no se carga de otro sitio). Las formas vienen de
**OpenFreeMap** (openfreemap.org): las mismas calles de OpenStreetMap,
gratis, **sin cuenta, sin clave y sin tarjeta**. Sólo se le piden los cuadros
de mapa que están en la pantalla, las letras para escribir los nombres y los
letreritos; no se le envían nombres, clientes, paradas ni pedidos. El crédito
de OpenStreetMap sigue a la vista y el de OpenFreeMap y OpenMapTiles se abre
desde la ⓘ de la esquina.

**El mapa de antes sigue ahí, y entra solo cuando hace falta.** Nadie tiene
que escoger nada (`js/entregas/map.js`):

- Un teléfono que **no puede** dibujar así (en general, anteriores a 2021; un
  iPhone con iOS 14 o menos) usa el mapa de antes y ni siquiera descarga el
  programa nuevo.
- Si el programa, la descripción del mapa o las calles **no llegan** —sin
  señal el primer día, OpenFreeMap caído— en unos segundos (5 como mucho)
  aparece el mapa de antes, con todo lo que ya estaba dibujado: paradas,
  caminos y camioneta. OpenFreeMap es un servicio gratuito que no promete
  nada («as-is»); por eso la app nunca depende de él.
- Si el mapa nuevo arranca pero, habiendo señal, **no dibuja ni una calle en
  15 segundos** (sus cuadros se rechazan, o se piden y nunca contestan, o el
  teléfono no logra leerlos), también entra el de antes.
- Si el mapa nuevo **tumba la página dos veces seguidas** en un teléfono
  (poca memoria), ese teléfono deja de intentarlo hasta la siguiente versión
  de la app, o tres días.
- **Se puede apagar.** En un teléfono: menú *Este teléfono* → «Mapa que
  gira». En todos a la vez, desde la oficina: panel → *Entregas* → *Mapa* →
  «Mapa que gira con la camioneta»; los teléfonos se enteran en segundos y
  cambian de mapa ahí mismo, aunque vayan manejando. No hay reglas nuevas que
  publicar: el interruptor se guarda en `routes/maps` (`classicMap`), que la
  oficina ya podía escribir y los teléfonos ya podían leer.

**Sin señal.** El teléfono guarda lo que ya vio de este mapa igual que
guardaba los cuadros del otro (`sw.js`, almacén `aguila-streets-v1`): el
programa (con el resto de la app, desde la primera vez), la descripción del
mapa, dónde están sus cuadros, los cuadros, las letras y los letreritos.

- Sólo se guarda lo que la pantalla pidió; **no se descarga mapa por
  adelantado**. Las condiciones de OpenFreeMap prohíben recolectar sus datos
  con un programa y permiten justo esto: volver a mostrar lo que ya se vio.
- Un cuadro se guarda **un mes** (sus propias respuestas permiten años) y se
  guarda por su lugar en el mapa, no por su dirección: ellos cambian de
  carpeta cada vez que rehacen el mapa del mundo, y así el teléfono no vuelve
  a descargar lo que ya tiene.
- Un cuadro de formas sirve para todos los acercamientos de cerca (los de
  imágenes eran uno distinto por cada nivel), y pesa poco: entre 6 y 37 KB en
  la zona medida. La ruta de una libreta son unas decenas.
- **Los primeros días**: donde no haya señal y todavía no se haya pasado con
  el mapa nuevo, se ven los caminos de la entrega, las paradas y la camioneta
  sobre un fondo liso (o con las calles en grueso), como pasaba con el otro
  mapa sobre gris. Con pasar una vez con señal, queda guardado.

**Lo que cuesta.** El programa pesa 1.1 MB más 0.5 MB (viaja comprimido, a
menos de la mitad) y se descarga una vez por versión, junto con la app. El
mapa sólo se vuelve a dibujar cuando se movería un píxel del teléfono: con la
camioneta parada no trabaja. En teléfonos de pantalla muy fina dibuja a doble
resolución, no a triple, y los edificios van planos: todo para que un
teléfono viejo pueda con él y no gaste batería de más.

**Las piezas.** `js/entregas/map.js` decide cuál mapa; `map-gl.js` es el que
gira; `map-classic.js` el de antes (el mismo código de la versión 92);
`map-parts.js` lo que comparten —cómo se ve una parada, la camioneta, los
colores de los caminos, el crédito—; `map-style.js` pide la descripción del
mapa de OpenFreeMap y le hace tres ajustes (edificios planos, nombres de las
calles un poco más grandes, y los caminos de la entrega encima de las calles
y debajo de los nombres).

Probado con un recorrido simulado sobre las calles de verdad de Leamington, y
con `tests/e2e/gira.e2e.mjs`. **En un teléfono de verdad falta verlo**: en
particular qué tan fluido va en teléfonos viejos. Para eso están los dos
interruptores.

### Versión 94: cada caja de la tienda con su propia app

La tienda tiene varias cajas, y cada una cobra la comida. Hasta ahora lo
hacían entrando al panel con una cuenta de la oficina, que abre todo. Desde
esta versión cada caja tiene **su propia app**:

```
https://<tu-dominio>/caja
```

Es la pantalla del mostrador —la de *Acción rápida*: cobrar, cambiar comidas,
dar de alta— **y nada de la oficina**: sin clientes, sin reportes, sin
ajustes, sin equipo, y sin un solo enlace que lleve a ellos. Se abre con el
**PIN** de la caja, se **bloquea** en los descansos, y al terminar el turno
**imprime su corte**. Tiene su propia entrada y su propio código
(`caja.html`, `js/caja/`), y se instala desde el navegador como app aparte,
con su icono.

Y un botón nuevo en el mostrador —en las cajas y en *Acción rápida*—:
**Historial de pagos**. Se busca a la persona y sale lo que debe ahora,
cuándo pagó la última vez y cada pago del más reciente al más viejo; tocar
uno lo imprime otra vez. Un pago cancelado sigue en la lista, tachado: «yo
pagué el día 5» se contesta con «sí, y se le regresó», no con un pago que
parece no haber existido.

#### Ponerla en marcha (una sola vez)

1. **Publica las reglas nuevas** (paso 13). En el panel, **Cajas** te lo pide
   con un botón **Copiar las reglas** para pegarlas en Firebase. Sin esto no
   se puede registrar ni activar ninguna caja; todo lo demás sigue igual.
2. **Registra las cajas**: panel → **Cajas → Nueva caja**. Cada una lleva su
   **nombre** (como sale en los recibos: «Caja 1») y su **PIN**, de 4 a 8
   números.
3. **Activa cada computadora**: en la computadora de la caja abre `/caja`. La
   gerente escribe ahí **su correo y su contraseña de la oficina**, escoge
   qué caja es esa computadora y confirma. Se hace una vez.
4. **Cada día**, quien atiende escribe el PIN de la caja. Eso abre el turno.

**La cuenta de la gerente no se queda en la caja.** Al entrar en el paso 3 no
inicia sesión en esa computadora: su cuenta se usa aparte, sólo en memoria,
para decir «esta es la Caja 1», y desaparece en cuanto confirma. Lo que queda
en la computadora es una cuenta hecha para esa computadora sola
(`caja.xxxxxxxx@aguilacocina.app`, la crea la app; no hay que anotarla ni
teclearla nunca), que la base de datos deja entrar al mostrador y a nada más.
Si esa computadora había corrido el panel, lo que el navegador tenía guardado
de la oficina se borra al activarla.

Si la cuenta de la computadora no se pudiera crear sola, la pantalla lo dice;
es el mismo permiso con el que se activan los teléfonos de Entregas.

#### El día en la caja

- **El PIN abre el turno.** Si en la oficina se pidió, antes pregunta con
  cuánto dinero empieza el cajón (el fondo para dar cambio).
- **La pantalla es la del mostrador**, con el nombre de la caja donde antes
  decía *Salir*. Todo lo que hace queda a nombre de la caja: el recibo dice
  «Atendió: Caja 1», y Movimientos también.
- **Bloquear** (el botón con el nombre de la caja) baja el teclado del PIN
  sobre todo. El turno sigue abierto; debajo no se ve ni se puede tocar nada,
  y lo que estuviera a medias se descarta —nada se guarda antes del último
  paso—. Si en la oficina se puso **bloqueo automático**, se bloquea sola a
  los minutos que se le dijeron sin que nadie la toque.
- **«Cobrado en este turno»** es lo de *esa* caja en *ese* turno, no lo del
  día: cada caja cierra contra su propio cajón.
- **Cerrar turno** muestra a cuánto llegó, pide contar el efectivo si la
  oficina lo pidió, y al confirmar **imprime el corte** y deja la caja
  cerrada hasta el siguiente PIN. Desde ahí —y desde el teclado— se puede
  imprimir otra vez.
- **Un turno que se quedó abierto ayer** se cierra primero, con su propio
  corte, al escribir el PIN al día siguiente.
- Recargar la página a medio turno regresa al mostrador sin pedir el PIN (una
  actualización lo hace sola); cerrar la ventana y volver más tarde, o
  recargar estando bloqueada, sí lo pide.

#### El corte

Sale en la impresora de recibos, en el mismo rollo:

- de quién es el turno, cuándo abrió y cerró, cuánto duró;
- **lo cobrado**, y cuánto en efectivo, débito y lo demás, con cuántos pagos
  cada uno;
- **cuántos pagos** y **cuántos clientes pagaron** (quien pagó dos veces
  cuenta una);
- los pagos cancelados, que se dicen y no se cuentan;
- **el cajón**: el fondo, el efectivo cobrado y lo que debe haber; y, si se
  contó, cuánto se contó y si **cuadra, falta o sobra**;
- **cada pago**, con su hora, su folio, el cliente y el monto;
- **todo lo demás que se hizo** en esa caja (un cambio de comidas, un alta,
  una deuda agregada), con su hora;
- cuántas veces se bloqueó y por cuánto tiempo, y dos líneas para firmar:
  quien entrega y quien recibe.

**El conteo es a ciegas.** Quien cuenta un cajón sabiendo cuánto debe haber
tiende a encontrar justo eso. La pantalla que pide el conteo no dice cuánto
se espera; la diferencia sale en el papel y en la última pantalla, cuando el
número ya no la puede seguir.

#### Desde la oficina: la pestaña Cajas

- **Cajas**: nombre, PIN (oculto hasta que se pide verlo), si está activa, en
  qué computadora está y cómo está ahora mismo — *Turno abierto* (desde qué
  hora, cuánto lleva cobrado y cuántos clientes), *Bloqueada*, *Cerrada*, *Sin
  computadora*.
- **Editar** una caja: cambiarle el nombre o el PIN (le llega al instante: el
  PIN viejo deja de abrir), apagarla, y sus opciones — **bloqueo automático**
  (nunca, o a los 5, 10, 15 o 30 minutos), **preguntar el fondo al abrir**,
  **contar el efectivo al cerrar** y **lo que puede hacer**: cada botón del
  mostrador se puede apagar para esa caja, y uno apagado no se dibuja. Cobrar
  siempre puede.
- **Quitar su computadora** la corta: deja de ser caja en cuanto pregunta
  algo a la base de datos, y vuelve a la pantalla de activar. Así se cambia
  una caja de computadora, y así una computadora vuelve a ser de la oficina.
- **Ver el turno** de una caja abierta, e **imprimir cómo va**; y **cerrarlo
  desde aquí** si alguien se fue sin cerrar: queda cerrado con lo cobrado
  hasta ese momento, sin conteo, y la caja pide su PIN para empezar otro.
- **Cortes**: cada turno cerrado, con su total, sus pagos, sus clientes y si
  cuadró. Tocar uno lo abre completo —cifras, cada pago, cada movimiento— y
  lo imprime otra vez; tocar un pago imprime ese recibo.

**Si un pago se cancela después de cerrado su turno**, el corte guardado
sigue diciendo lo que decía —es lo que se imprimió y se firmó—, y al abrirlo
la oficina ve el aviso y las cifras de hoy: un pago menos, marcado
*Cancelado*.

#### Qué puede y qué no puede una caja

Lo decide la base de datos (`firestore.rules`, `isCaja()`), no la pantalla:

- **Puede** leer y escribir lo que el mostrador necesita: farmas, clientes,
  cuentas y recibos, y lo que se deja en el Programador.
- **No puede** leer el equipo, los PIN de nadie —ni el suyo: lo que tiene es
  un revoltijo del PIN para comparar lo que se teclea—, los mensajes de los
  clientes, Movimientos, ni nada de la cocina o de Entregas; no puede cambiar
  un precio ni ningún otro ajuste; no puede borrar a una persona, una farma
  ni un recibo; y **cada recibo que escribe lleva el nombre de su caja, que
  la base de datos comprueba**: una caja no puede poner dinero en el turno de
  otra, ni leer los turnos de otra.
- **No lleva a cabo el Programador.** Lo siguen haciendo las computadoras de
  la oficina y de la cocina: un pago programado para hoy caería en el turno
  de la caja que lo aplicara, sin dinero en su cajón.
- **Las direcciones de la oficina la regresan a la caja.** Teclear la del
  panel, la de Empaque o la de Entregas en esa computadora la devuelve a
  `/caja`.

Lo que conviene saber: el PIN y el bloqueo son la puerta de la caja para
quien la atiende, y la app nunca le entrega el PIN a la computadora. Pero una
persona con conocimientos técnicos sentada frente a una computadora ya
activada puede hacer, con las herramientas del navegador, lo mismo que la
caja puede hacer —no más—. La pared que no se salta es la de la cuenta: nada
de la oficina.

#### Para quien mantiene esto

- `js/caja/main.js` es el arranque y decide qué se ve: la puerta, el teclado,
  el mostrador, el cierre. `views.js` son sus pantallas propias, `closing.js`
  el cierre de turno, `local.js` lo poco que guarda el navegador.
- El mostrador es **el mismo código** que *Acción rápida*
  (`js/screens/quick.js`); lo que cambia en una caja está en
  `js/data/station.js`: de quién es el nombre, qué turno, qué puede.
- `js/lib/caja.js` es la aritmética, sin base de datos: la cuenta de la
  computadora, el revoltijo del PIN, los permisos y `shiftReport`, de donde
  salen el corte en pantalla (`js/ui/shift-report.js`) y en papel
  (`shiftSheet` en `js/ui/print.js`).
- Cada recibo de una caja lleva `cajaId`, `cajaName` y `shiftId`; la
  cancelación de un pago los copia, para que el turno de ese pago deje de
  contarlo.
- Una caja abierta le pregunta a la base de datos si sigue siendo caja cada
  dos minutos y cada vez que pasa algo en ella: lo que ya estaba escuchando
  sigue contestando un rato después de que la oficina la corta.

### Español · English

El panel y la cocina se pueden ver **en español o en inglés**. El botón
**ES · EN** está abajo en el menú de la izquierda, en **Ajustes**, en la
pantalla de entrada y en la cocina.

- **Es de cada computadora**, no de la cuenta: la oficina puede trabajar en
  inglés mientras la cocina empaca en español. Se queda como lo dejaste
  aunque cierres el navegador.
- **Lo impreso sale en el idioma de la pantalla**: el reporte, las listas, los
  recibos (tickets) y las etiquetas. Si la computadora está en inglés, todo
  sale en inglés; si está en español, todo en español. La única excepción es
  el aviso de un día sin servicio de las etiquetas, que siempre sale en
  español: es para el cliente.
- **Lo que se guarda o se le manda al cliente sigue en español**: los mensajes
  automáticos que le llegan al cliente, las líneas de Movimientos, lo que hizo
  el Programador. Las otras computadoras y la app de los clientes leen lo
  mismo; en una computadora en inglés se muestra traducido.
- **Lo que escribe la gente no se traduce**: nombres, notas, mensajes,
  nombres de farmas y ubicaciones.

Para programadores: cada texto que se lee pasa por `t('…')` (`js/lib/i18n.js`)
con el español como clave; el inglés está en `js/lib/i18n-en.js`. Un texto sin
inglés todavía se ve en español, nunca vacío.

### 11. Correr en local

No hay dependencias ni build. Cualquier servidor estático sirve:

```sh
npx http-server . -p 5173 -c-1
# o: python3 -m http.server 5173
```

Abre `http://localhost:5173` para el panel y
`http://localhost:5173/empaque.html` para la cocina — en local hay que escribir
el `.html`, porque la dirección corta `/empaque` la resuelve Netlify. Agrega
`localhost` en **Authentication → Settings → Authorized domains** si el inicio
de sesión falla.

> Los módulos ES no funcionan abriendo `index.html` con `file://`. Usa un
> servidor.

### 12. Publicar en Netlify

El sitio se publica solo: Netlify vigila la rama del repositorio y sube cada
push. No hay build — la raíz del repositorio *es* el sitio, y `netlify.toml` ya
trae la configuración.

Al conectar el repositorio en Netlify:

| Campo | Valor |
|---|---|
| Branch to deploy | `claude/el-aguila-cocina-app-yo40te` |
| Build command | *(vacío)* |
| Publish directory | `.` |

**¿Ya se publicó? Mira el número de versión.** Cada actualización sube el
número en uno (`js/version.js`), y se ve en cada computadora: al pie del menú
de la izquierda en el panel, en la barra de Acción rápida y del menú de la
cocina, debajo del teclado del número, en la pantalla de entrar, y completo en
**Ajustes → Acerca de**, con el día y qué trajo esa actualización. Si una
computadora dice un número más bajo que el de la última actualización, el cambio
está bien: es esa computadora, o Netlify, la que va atrás.

1. En Netlify → **Deploys**, el de hasta arriba debe ser el último push y decir
   *Published*. Si no, revisa que **Branch to deploy** sea la rama de arriba y
   que los builds no estén detenidos, y usa **Trigger deploy → Deploy site**.
2. En la computadora, **Ctrl+Shift+R** una vez; en las de la cocina en modo
   kiosco, cierra Chrome y ábrelo otra vez.

**Autoriza el dominio en Firebase.** Sin esto el inicio de sesión falla con
`auth/unauthorized-domain`: consola de Firebase → **Authentication → Settings →
Authorized domains → Add domain**, y agrega el dominio de Netlify
(`tu-sitio.netlify.app` y tu dominio propio si lo tienes).

### 13. Publicar las reglas

**Publicar el sitio no publica las reglas.** Son dos cosas distintas y es la
causa más común de «ya lo arreglé pero sigue igual». Netlify sube la app;
Firestore no se entera.

Las reglas se publican desde la consola, sin instalar nada:

1. Consola de Firebase → **Firestore Database → Reglas**.
2. Pega el contenido de `firestore.rules` y **Publicar**.

**Cuándo volver a pegarlas.** Cada vez que cambia `firestore.rules`. La última
vez es para **la versión 94**: las **cajas** de la tienda — sus PIN, sus
computadoras y sus turnos. El panel lo dice solo: en **Cajas** sale el aviso
con el botón **Copiar las reglas**, y mientras no se publiquen las cajas no
se pueden registrar ni activar (lo demás sigue funcionando igual). Antes fue para
**la versión 88**: las notas rápidas de los repartidores y los
caminos que aprende el mapa. La anterior, para **Entregas** (versión 87): los
teléfonos de reparto, las rutas y las entregas del día. El panel lo detecta
solo: en **Entregas** sale el aviso con el botón **Copiar las reglas**, y
mientras no se publiquen nada de lo anterior deja de funcionar. Antes fue para **Movimientos** (`movements`) y
para **el Programador** (`scheduled`).

**Los índices.** Hacen falta dos, y no se pegan: se crean con un clic. La
primera vez que abras la ficha de un cliente o su lista de recibos, si falta
alguno el panel te muestra **Crear el índice en Firebase** con el enlace ya
armado. Tarda un minuto en quedar listo y no hay que volver a tocarlo.

Los dos están en `firestore.indexes.json` por si prefieres subirlos de golpe
con `firebase deploy --only firestore:indexes`. Ahí también está el de los
**mensajes** que usa Movimientos (ver *Movimientos*), que se crea igual: con
el botón que sale la primera vez.

> Sólo hace falta cuando cambian las reglas mismas. Agregar gente al equipo,
> registrar ranchos o dar de alta clientes **no** requiere republicar nada: eso
> se escribe desde el panel.

### Versión 95: un día sin entregas se dice, y una revisión de todo el sistema

Empezó con una captura: la app de Entregas, un domingo en la noche, con las dos
libretas en **«0 paradas hoy · 0 bolsas · 0 comidas»**. No se había perdido
nada. La cocina sirve de lunes a sábado, así que el conteo del domingo —el que
publican las computadoras de la cocina para los teléfonos— estaba vacío, y la
pantalla lo mostraba con tres ceros y ni una palabra. Leído en un teléfono,
eso es una app descompuesta.

**Ahora un día sin entregas se dice, con lo que sale después:**

```
Libreta 1
Hoy no hay entregas en esta libreta.
┌ Próxima entrega: mañana, lunes ┐
│  62 paradas   80 bolsas   240 comidas │
```

- **En el teléfono** (Inicio de Entregas), en lugar de los ceros. Los tres
  botones de cada libreta siguen exactamente como estaban.
- **En «Entregar»**: «Hoy esta libreta no lleva pedidos. Próxima entrega:
  mañana, lunes.»
- **En el panel**, Entregas → Hoy: «Sin entregas hoy» y la misma línea, en
  lugar de «Sin salir · 0 paradas · 0 bolsas».
- **En Empaque**, la tarjeta de una libreta con sus casas pero sin nadie que
  coma hoy decía «Sin ubicaciones asignadas». Dice «Hoy no come nadie de esta
  libreta».
- Si la siguiente entrega no es mañana —un sábado, para una libreta que no
  sale en sábado— dice el día: «Próxima entrega: lunes 28 de diciembre».

**De dónde sale «lo que sigue».** Un teléfono de reparto no puede leer a los
clientes; sólo sabe lo que la cocina le publica. Hasta ahora eso era el conteo
de hoy. Las computadoras de la oficina y de la cocina publican además, por
libreta, **los totales de los siete días que siguen**
(`deliveryDays/ahead_{lineId}`, `loadsAhead` en `js/lib/route.js`): cuántas
paradas, personas, comidas y bolsas, y nada más. Se cuenta con la gente como
va a estar ese día (`servedOn` en `js/data/store.js`): sin quien ya tuvo su
último día, y con lo que el **Programador** tiene para los días de en medio ya
hecho (`clientsBy` en `js/lib/schedule.js`) — «dos comidas desde el lunes»
está en el lunes de esa cuenta. Es lo que se sabe hoy: el conteo de cada día
lo sigue haciendo esa mañana, y ése manda.

- **Un domingo en que nadie abre una computadora** el teléfono lo dice igual:
  lo dejaron escrito las del sábado.
- **Un día de trabajo, antes de que abra la cocina**, sigue diciendo «La
  cocina todavía no publica lo que lleva hoy cada parada»: lo previsto no se
  hace pasar por el conteo de la mañana.
- **No hay reglas nuevas que publicar.** Vive con los días, bajo un nombre que
  ningún día puede tener, y las reglas que ya cuidan `deliveryDays` lo cuidan:
  la cocina escribe, el teléfono sólo lee.

**El conteo ya no se pisa con lo que una computadora recuerda.** Buscando por
qué podía salir un cero apareció otra manera: una computadora que se quedó
prendida y amanece sin internet recuerda a la gente de ayer y ningún conteo de
hoy, y escribía el suyo — que caía encima del bueno al volver el internet.
Ahora espera la palabra de la base de datos antes de escribir
(`{ fresh: true }` en `watchDay`), y una que no pudo leer a los clientes no
publica nada (antes: una lista que no se pudo leer es una lista vacía, y el
conteo decía que hoy no come nadie).

#### La revisión

Con eso se revisaron las cuatro apps de punta a punta, buscando lo mismo: lo
que sólo falla un día que las pruebas no veían. La gente de las pruebas comía
los siete días, y las pruebas corrían el día que tocara; ahora pueden mover el
reloj de la página (`clock` en `tests/e2e/harness.mjs`) y hay una, entera,
para el domingo. Lo que salió y quedó corregido:

**Empaque y libretas**

- **Tomar una casa nueva para una libreta dejaba sin libreta a las otras casas
  nuevas de esa farma.** Una casa que nadie ha puesto en una libreta se empaca
  con el resto de su farma, mientras la farma esté en una sola. Al tomar una
  —desde «Organizar libreta» o desde «Escoger sus ubicaciones»— la farma
  quedaba en las dos, y las demás casas nuevas, en ninguna: su gente no se
  empacaba hasta que alguien veía el aviso. Ahora quedan escritas en la
  libreta que las estaba empacando (`keepAdopted`).
- Guardar «Escoger sus ubicaciones» ya no tira la clave de una casa que se
  borró, que podía ser lo único que ataba la farma a esa libreta.
- El **Tablero de hoy** que se queda abierto de noche se cierra solo al
  cambiar el día (mostraba lo de ayer con la gente de hoy) y ya no escribe su
  «visto» de ayer encima del de hoy.
- La nota **de hoy** de un cliente sale también en la pantalla de empaque, no
  sólo en la etiqueta; y «Quitar la de hoy» la quita, en vez de sólo vaciar el
  cuadro.
- Un usuario apagado ya no cuenta como «número repetido» ni alarga el teclado.

**Programador**

- **Dos cambios temporales seguidos dejaban a la persona en el primero, para
  siempre.** «2 comidas del 14 al 20» y luego «3 comidas del 21 al 27»: el 28
  quedaba en 2, y así se cocinaba y se cobraba. Lo que termina ayer ahora se
  regresa *antes* de aplicar lo que empieza hoy.
- Un «empieza el lunes» ya no reactiva a quien la oficina dio de baja antes de
  ese lunes.
- Quien iba a empezar el 21 y entra antes (cancelando su inicio programado, o
  con un «vuelve a estar activo») empieza ese día también para el cobro: su
  primera quincena ya no se queda sin facturar.
- «Cancelar» e «Intentar otra vez» miran cómo está el cambio *en ese momento*:
  desde una ventana vieja se podía «cancelar» algo ya hecho (y no regresaba
  nunca) o repetir una deuda o un pago.
- Un cambio que se hizo un día tarde (nadie abrió el domingo) sale en
  Novedades el día que se hizo; y dar de baja a alguien que ya estaba en pausa
  ya no anuncia «−2 comidas hoy».

**Cajas**

- **Una caja bloqueada se podía operar con el teclado.** El teclado del PIN
  tapaba el mostrador para el ratón, pero con Tabulador y la barra espaciadora
  se llegaba a los botones de abajo: «Cerrar turno», «Cobrar». Ahora lo que
  queda debajo es inerte —ni foco, ni teclas, ni clics— y el mostrador mismo
  no empieza nada mientras está tapado.
- El bloqueo automático también corre a medio «Cerrar turno» y en la pregunta
  del fondo.
- «Cerrar este turno desde aquí», en la oficina, ya no vuelve a cerrar (y deja
  sin conteo) un turno que su cajera cerró mientras la ventana estaba abierta.
- Guardar, quitar la computadora o eliminar una caja desde una ventana vieja
  ya no devuelve a la vida la computadora que se había quitado.
- **Historial de pagos sin internet** dice que sólo muestra lo que esa
  computadora recuerda; antes decía «Ninguno registrado».
- Un pago que se cobró sin internet y luego se **repartió** ya no sale en el
  corte como «pago cancelado».
- El último corte queda recordado en cuanto se cierra el turno (no hasta tocar
  «Listo»), dos ventanas de la misma caja ya no abren dos turnos, y «Cerrar
  turno» abierto antes de que lleguen los pagos ya no se queda en «Leyendo…».
- Las tres preguntas que desconectan una computadora avisan que lo que cobró
  sin internet y no ha subido se pierde.
- Al volver de un descanso, la nota de «volvió» se escribe en el instante del
  PIN. Si la página se recargaba en ese mismo instante, no alcanzaba a
  guardarse: la oficina seguía viendo esa caja «Bloqueada» mientras cobraba, y
  el corte contaba un descanso sin fin. El mostrador lo vuelve a decir solo.

**Entregas**

- Un recorrido de **otro día** ya no se anuncia en Inicio («Hay un recorrido
  sin terminar…», con «Seguir el recorrido» como botón grande, que abría un
  recorrido vacío).
- Arrastrar una parada en «Ver la ruta» mientras llega cualquier dato ya no
  guarda el orden a medio arrastrar.
- «La camioneta salió» se anota cuando sale *de la cocina*, no por abrir
  «Entregar» lejos de ella; y una vez por día.
- A medianoche con la pantalla prendida el teléfono vuelve a pedir el PIN.
- El código del enlace de activación se usa una sola vez (después de
  «Desactivar este teléfono» se reactivaba solo).
- El mapa que gira, en un teléfono al que tumba la página, descansa los tres
  días que debía en vez de volver a intentarlo cada dos aperturas.
- «Mejor orden aplicado» se quita cuando el orden se cambia a mano o por un
  recorrido; la lista de «Todas las paradas» se actualiza estando abierta; un
  PIN de cinco dígitos con mala señal ya no se queda sin comprobar.

**Oficina**

- La ficha de un cliente borrado dice «Este cliente ya no existe» (era una
  rueda que no paraba).
- El buscador de Libreta y de Ranchos ya no pierde el cursor cada vez que
  llega un pago.
- Una deuda no se guarda con el año a medio escribir (el año 26).
- Un mensaje sin leer de alguien cuya ficha se borró ya no deja un «1» que
  nadie puede quitar; y un mensaje no se marca leído mientras se lee más
  arriba.
- Mover el día de pago hacia atrás ya no marca a la persona como «Pago por
  adelantado».
- Quitar una deuda vuelve a preguntar a la base de datos si de verdad no tiene
  pagos.
- Sin internet, lo que necesita leer antes de escribir (corregir un saldo)
  dice «no se guardó», no «se guardará al reconectar».

**Para todas**

- **Recargar una app justo cuando abre podía cerrar la sesión.** Quién está
  dentro se guardaba en dos pasos: la sesión arrancaba guardada en un lugar
  del navegador y enseguida se le pedía pasarse a otro. En cada apertura se
  copiaba, se borraba y se volvía a copiar, y por un momento no estaba en
  ninguno de los dos. Una página recargada en ese momento —una actualización
  que entra justo después de abrir, un segundo «jalar para actualizar»— volvía
  sin sesión: un teléfono de reparto pidiendo su código de activación a media
  ruta, una caja pidiendo a la gerente, la cocina su contraseña. Ahora el
  lugar se dice al arrancar (`initializeAuth` en `js/firebase.js`), no se
  mueve nada, y quien ya estaba dentro sigue dentro. Lo mismo en la app de los
  clientes (su versión 39).
- Una actualización que se baja a medias (señal a ratos) ya no reemplaza la
  copia completa que el teléfono tenía para trabajar sin señal (`sw.js`).
- Palabras: «1 parada guardada», «1 comida/día», «Espera 1 segundo», «a la
  1:05 p.m.», «Terminó a las 11:40 a.m.» con un solo punto, y otra veintena de
  frases que no concordaban con su número.

#### Lo que quedó anotado, sin tocar

Son decisiones de la cocina, o cambios que hay que hacer con calma y avisando,
no arreglos:

- **Las cuentas no piden correo verificado.** Quien conozca una dirección que
  está en Equipo (o en la ficha de un cliente) y todavía no tiene cuenta puede
  crearla y entrar como esa persona. Mientras las cuentas se den de alta en
  Authentication *antes* de agregarlas, no pasa. Cerrarlo del todo es pedir
  verificación en las reglas, y eso deja fuera a todos hasta que verifiquen.
- **Una computadora de caja que se quita con cobros sin subir** los pierde. Ya
  avisa; para que no se pierdan habría que «retirarla» en vez de borrarla
  (reglas nuevas).
- **Un cambio de plan a media quincena** se cobra completo con el plan del
  último día de la quincena. Es la regla escrita (ver *Versión 86*).
- **La app de los clientes** no muestra como deuda una quincena terminada que
  todavía no tiene factura.
- Una pantalla abierta sólo se entera de una versión nueva cuando cambia
  `sw.js`; y con señal muy débil la app espera a la red aunque tenga todo
  guardado.

#### Para quien mantiene

- `tests/e2e/descanso.e2e.mjs`: un domingo, un sábado en que una libreta sale
  y la otra no, un lunes antes y después de abrir la cocina, una computadora
  que arranca sin internet, y lo mismo en inglés.
- `tests/unit/ahead.test.mjs`, `tests/unit/packing.test.mjs` y
  `tests/unit/words.test.mjs` (la una es «a la 1:08»: una prueba del panel
  buscaba «Salió a las» y sólo fallaba entre la una y las dos).
- `worker.e2e.mjs` recarga el teléfono doce veces seguidas, en cada momento de
  su arranque, y comprueba que la sesión nunca se borra de donde se guarda;
  `caja.e2e.mjs` deja un turno diciendo «bloqueado» mientras la página no
  está —como en el momento de una recarga— y espera a que el mostrador, al
  volver, lo corrija. Las dos cosas salieron al correr todo junto: ninguna
  prueba las buscaba.
- Las pruebas de punta a punta ya no fallan por correr a caballo de la
  medianoche: la que empezaría en los últimos diez minutos del día espera al
  siguiente (`clearOfMidnight`). Salió en la primera de las tres corridas
  completas de esta versión, que arrancó la de cajas a las 11:58 p.m.
- En `worker.e2e.mjs`, la prueba del cuadro de mapa «guardado hace más de un
  mes» envejecía *el primero que el teléfono guardó*. Cuál es el primero
  depende de la suerte de la red, y a veces era uno de los cuadros anchos que
  la pantalla sólo pide mientras los otros tardan: no lo volvía a pedir, y la
  prueba fallaba una de cada tantas. Ahora escoge uno que la pantalla pide
  cada vez que abre.
- En `caja.e2e.mjs`, la prueba del Tabulador pedía que el foco quedara
  *siempre* en un botón del teclado del PIN. Cuando el teclado se vuelve a
  dibujar (llega la confirmación del bloqueo) el botón que tenía el foco se
  reemplaza y, por un instante, no lo tiene nada. Lo que no puede pasar es
  que lo tenga el mostrador, y eso es lo que ahora comprueba.
- El reloj de una página de prueba se mueve con `open(site, { clock: {
  weekday: 0, hour: 22 } })`; sólo se mueve el de la página, no el de la base.

### Versión 96: cada quien abre la caja con su propio PIN

La pregunta fue doble: que se pueda **registrar a los empleados con un PIN de
seis dígitos**, y que se puedan **preparar las tres computadoras** —entrar en
cada una con la cuenta de la oficina y tocar «Caja 1», «Caja 2» o «Caja
Rápida».

Lo segundo ya funcionaba, y ahora tiene su propia prueba, con esos tres
nombres y PIN de seis números (`tests/e2e/tres-cajas.e2e.mjs`): tres
computadoras distintas, la misma cuenta de la oficina en las tres, cada una
queda como su caja y no como otra, abre con sus seis dígitos, cobra, se
bloquea, se apaga y se prende, y cierra con su corte.

Lo primero no existía. Una caja tenía **un** PIN, el suyo, y quien la
trabajara lo usaba: el corte decía «Caja 1» y nada de quién. Ahora:

**En la oficina, Cajas → Cajeros.** Se registra a cada persona una vez, con
su nombre y su PIN (de 4 a 8 números; seis, si así los quieren). Por omisión
abre todas las cajas; se le pueden dejar sólo algunas.

```
Cajeros · 3                                   [ Nuevo cajero ]
  Ana Gómez      Abre todas las cajas · PIN de 6 números
  Luis Rápido    Abre Caja Rápida · PIN de 6 números
  María Pérez    Abre todas las cajas · PIN de 6 números
```

**En la caja.** El teclado acepta el PIN de cualquiera de ellos, y el de la
caja como antes. Con el de una persona, el mostrador dice quién está
(«María Pérez · Caja 1») y con ese nombre queda lo que haga:

- el **recibo** («ATENDIO: María Pérez · Caja 1»), el historial de pagos del
  cliente, Reportes y Movimientos;
- el **turno**: quién lo abrió, quién volvió de cada descanso, quién lo cerró;
- el **corte impreso**: «ABRIO EL TURNO: …», «CERRO EL TURNO: …», y si hubo
  alguien más en medio, «EN LA CAJA: …»;
- en la oficina, la tarjeta de la caja («Abierto desde las 9:02 · María
  Pérez») y la lista de cortes.

Un descanso lo puede cubrir otra persona: una bloquea, la otra escribe su
PIN, y desde ahí lo que se cobra va a su nombre, en el mismo turno y el mismo
cajón.

**Son las mismas personas de la cocina.** Un cajero es un usuario de Empaque
→ Configurar, con un interruptor más (`packers/{id}.caja`): una persona, un
PIN, en todo. Quien se crea desde Cajas nace sin permisos de cocina —su PIN
sólo abre las cajas—, y a quien ya empaca o entrega se le puede dar la caja
con un toque. Cambiarle el nombre o el PIN en cualquiera de las dos pantallas
llega a las cajas; borrarlo o desactivarlo, también.

**Cuándo vale un cambio.** Un PIN nuevo, o quitar a alguien, vale desde la
próxima vez que la caja pide el PIN: no le cierra el mostrador a quien está
cobrando en ese momento. Para cortar en el acto está lo de siempre: apagar la
caja (se bloquea sola y dice por qué) o cerrar su turno desde la oficina.

**La computadora nunca tiene los PIN.** Como ya pasaba con el de la caja,
recibe una revoltura de cada uno, atada a *esa* caja (`people` en
`cajaKeys/{id}`): los mismos seis dígitos son otra cosa en Caja 2. Una
computadora no puede leer a los usuarios, ni agregarse a alguien, ni tocar su
propia llave — eso ya lo decían las reglas, y **no hay reglas nuevas que
publicar**.

**Números de distinto largo.** El teclado entra en cuanto lo tecleado es un
PIN. Si el de la caja es de cuatro y el de alguien de seis que empieza igual,
el de cuatro espera la palomita (✓) y el de seis entra en su sexto dígito
(`hold`). Lo que no se acepta es el mismo número para una caja y una persona.

**La oficina mantiene avisadas a las computadoras.** Una computadora conoce
a cada persona por la revoltura de su número y no puede leer a los usuarios:
hay que decirle cuando alguien cambia. Mientras haya un panel abierto —en
cualquier pantalla, no sólo en Cajas—, compara lo que cada computadora tiene
con lo que debería tener y lo corrige solo, lo haya cambiado quien lo haya
cambiado. Importa sobre todo estos días: un panel que se quedó abierto desde
antes de esta versión no sabe nada de cajeros, y si desde ahí se edita una
caja, escribe su llave como siempre y la deja sin gente. El siguiente panel
al día la repone en menos de un segundo.

Como escribe solo, tiene freno: a una misma computadora le dice lo mismo dos
veces a lo más en cinco minutos. Si dos ventanas llegaran a deshacerse una a
la otra, serían unas escrituras de vez en cuando, no una pelea a la velocidad
de la red sobre una base de datos con cuota diaria. Algo *distinto* —otro
cambio de PIN— se dice en el acto.

Y tres cosas que salieron al probarlo:

- **El teclado de la cocina seguía a los cajeros.** Los cajeros se guardan
  con los usuarios de la cocina —es la única lista de gente con PIN—, y el
  teclado de Empaque espera tantos dígitos como el PIN más largo de la lista:
  con cajeros de seis, dibujaba seis puntos y un número de cuatro mal
  tecleado se quedaba esperando dos más antes de decir que no era de nadie.
  Ahora cuenta sólo a quien tiene algo que hacer en la cocina
  (`kitchenPinLength`): cuatro puntos, como siempre. El día que a un cajero
  se le dé un permiso de cocina, sus seis dígitos cuentan.
- Si quien cubre un descanso tecleaba su PIN antes de que la base de datos
  le devolviera a esa ventana su propio bloqueo —sólo una máquina teclea tan
  rápido—, el turno quedaba con dos líneas de «volvió». Ya no.
- El paso 4 de «La app» decía que la caja se abre «con el PIN de la caja»;
  dice que con ése o con el de cada persona.

#### Para quien mantiene

- `js/lib/caja.js`: `cashiersFor` (a quién se le dice a cada computadora),
  `whoOpens` (de quién es el número tecleado), `pinLengths`, `cashiersMark`
  (para comparar dos listas), `cashiersDue` y `noteSaid` (el freno).
- `js/data/cajas.js`: `setPackerCaja`, `cashiersBehind` (qué computadoras no
  tienen lo que deberían: se compara contra las llaves mismas, no contra una
  nota de lo último enviado), `publishCashiers` (escribe sólo `people` y
  `hold`, y sólo en las que van atrás) y `startCashierPublisher`, que
  `js/app.js` arranca con el panel, junto al publicador de cargas de
  Entregas. `saveCaja` escribe la llave entera, con su gente.
- El publicador sólo actúa sobre lo que dice el servidor, nunca sobre lo que
  la computadora recuerda (`fromCache`): con una lista vieja repondría un
  PIN viejo durante el instante que tarda en llegar la buena.
- `js/data/packing.js` no cambió: es parte de la app de Entregas y no carga
  nada de las cajas.
- 410 comprobaciones de reglas (4 nuevas, sin cambiar las reglas), 11 pruebas
  de unidad nuevas, y `tres-cajas.e2e.mjs` (139 comprobaciones).

---

### Versión 97: el camino a cada parada, y ninguna parada fuera de la lista

Dos cosas pidió la oficina, con dos fotos de *Entregar*: que una parada «no
tiene una forma exacta de llegar» —una línea recta punteada donde las demás
tienen su camino, con sus vueltas—, y estar seguros de que **ninguna
dirección se queda fuera** de la lista de entrega, tenga o no su punto
guardado.

#### El tramo punteado

Una línea punteada en el mapa quiere decir «para este tramo no tengo camino»:
ninguna camioneta lo ha recorrido y el proveedor de mapas (Esri) no dio uno.
Con la clave puesta eso debería pasar casi nunca, y pasaba por tres razones
que ya no dejan el tramo así:

- **Un lugar al que su mapa no llega tumbaba el día entero.** El recorrido
  del día se pregunta completo, en una sola pregunta. Si entre dos paradas
  seguidas su mapa no encuentra por dónde pasar, Esri no contesta «falta ese
  tramo»: contesta «sin solución» **para todo el recorrido**. Cuarenta
  paradas sin camino por una. Ahora el recorrido se pregunta hasta que cada
  tramo tiene su camino o se preguntó por él solo (`askDrive`): completo;
  si no contestan, sus dos mitades, y las de ésas, hasta que el tramo sin
  camino queda solo y todos los demás tienen el suyo. En un día de cuarenta
  paradas son unas doce preguntas, una sola vez.
- **Un hueco en una respuesta que sí llegó** (un lugar que no pudieron poner
  sobre ninguna calle) se daba por perdido ese día. Ahora cada hueco se
  pregunta solo, una vez.
- **La camioneta no estaba sobre el camino que se le mostró**: salió de otro
  lado que no es la cocina, tomó otra calle, o se escogió una parada fuera de
  su turno. Ahí el mapa ponía puntos en línea recta desde la camioneta y la
  distancia con «≈». Ahora **pide el camino desde donde está la camioneta**
  hasta la parada en turno, lo dibuja como el camino a seguir y da los
  kilómetros y minutos por él. Mientras la camioneta siga ese camino no se
  vuelve a preguntar.

Lo que **no tiene camino de verdad** —Esri lo dijo preguntado por ese tramo
solo— queda anotado en el teléfono (el tramo, y el lugar cuando es el lugar
el que no tiene por dónde) y no se vuelve a preguntar en tres días: ni
mañana en la mañana, ni desde otra parada. Ese tramo sigue saliendo punteado
hasta que una camioneta lo recorre; desde entonces su camino es el que
recorrió, como siempre. Y ya no sale punteado sin explicación: cuando esa
parada está en turno, la pantalla lo dice —«El mapa no tiene camino hasta
esta parada: la línea punteada es sólo una guía recta. Usa el botón de mapas;
cuando una camioneta lo recorra, queda guardado.»— y el botón **Mapas** de la
parada lleva con voz.

Para que nada de esto pueda gastarse la cuota gratis:

- El camino desde la camioneta se pide sólo con clave, con señal y con una
  lectura confiable del GPS; no a menos de 200 m de la parada; **a lo más una
  vez por minuto**, seis veces por parada, y nunca con las últimas diez
  preguntas del día, que son para el recorrido.
- Si Esri rechaza la clave, no hay señal o se llegó al tope del día, **no se
  le pregunta nada** —ni el recorrido ni el camino desde la camioneta—
  durante cinco minutos; si vuelve a pasar, quince; luego cuarenta y cinco, y
  una hora.
- El tope propio sube de 40 a **60 preguntas por aparato por día**. Dos
  teléfonos en ese tope todos los días del mes son menos de 4 000 rutas; la
  cuota gratis es de 20 000.

**Qué se le envía a Esri, desde esta versión:** además de las coordenadas de
la cocina y de las paradas, **la posición de la camioneta** en el momento en
que se pide el camino desde ella. Sigue sin enviarse ningún nombre, persona
ni pedido. Ese camino no se guarda: ni en la base de datos ni en el teléfono
(mañana la camioneta estará en otro lado).

Lo que dicen sus condiciones, releídas para esto (diciembre de 2026): las
de ArcGIS Location Platform permiten la «guía de navegación en tiempo real»
salvo dentro de los sistemas del vehículo y en apps cuyo fin es dar
navegación al público (*Product-Specific Terms of Use*, nota 5), y permiten
guardar lo que devuelve el servicio de rutas para uso interno (*ArcGIS
Location Platform Agreement*, 3.1.d.6.D). Una app de reparto propia de la
cocina no es ninguna de las dos excepciones.

**Lo que no se pudo ver desde aquí.** Cuál de las tres razones era la de la
foto: no hay forma de ver desde el código lo que Esri le contestó a ese
teléfono. Las tres están probadas contra un proveedor simulado que contesta
como dice su documentación; con la clave de verdad, lo que hay que mirar es
que el tramo entre las paradas 11 y 12 salga con su camino, y que al abrir
*Entregar* lejos de la cocina la línea a la primera parada sea continua.

#### Ninguna parada fuera de la lista

Una parada está en la lista de *Entregar* **porque ahí come alguien hoy**
—lo cuenta la cocina, de la misma lista con la que empaca—, no porque tenga
su punto. Eso ya era así y ahora tiene su prueba. Lo que se encontró
revisándolo, y cambió:

- **Gente sin ubicación dentro de su farma, y farmas sin ninguna
  ubicación.** El teléfono no puede leer clientes: de que en «Rancho Solo»
  come alguien sólo se entera por el conteo de la cocina. Esa parada sí
  salía, pero **al final de la lista**, aunque su farma estuviera en la
  parada 5: cuarenta paradas después es como se pasa de largo una casa.
  Ahora va donde se recorre: junto a las demás paradas de su farma (o donde
  la ponga el orden de la ruta), y sólo al final si nada de su farma está en
  la ruta.
- **El mapa no decía que le faltaban paradas.** Una parada sin punto no se
  puede dibujar. Ahora el mapa lo dice arriba a la izquierda —**«3 paradas
  sin punto»**— y al tocarlo abre la lista. La pantalla de inicio lo dice
  antes de salir («3 paradas de hoy no tienen punto: están en la lista, no en
  el mapa») y las marca en «Hoy, en este orden». Cuando a una le toca su
  turno, la pantalla lo dice y ofrece **Guardar ubicación**: quien llega
  guarda el punto, también el de una farma sin ubicaciones.
- **Una libreta cuyas paradas sólo conoce el conteo** (puras farmas sin
  ubicaciones) tenía el botón *Entregar* apagado. Ya no.
- **Una ubicación con pedido que no está en ninguna libreta** no la empaca
  nadie ni va en ninguna camioneta. La cocina ya lo avisaba en rojo (Avisos,
  Empaque). Ahora viaja también con el conteo del día (`unplaced`: el nombre
  de la farma, el de la ubicación y cuántas personas; ningún nombre de
  persona) y los teléfonos lo dicen en el inicio y en la lista: «1 ubicación
  con pedido hoy no está en ninguna libreta — Los Pinos · Casa 1 (1 persona).
  Ninguna camioneta lo lleva. Avisa a la cocina antes de salir.»

Lo que sigue igual, y conviene saber: **antes de que la cocina publique el
conteo del día** (lo hace sola cualquier computadora del equipo que esté
abierta, la de empaque incluida) el teléfono muestra la ruta completa y dice
que el conteo no ha llegado; las paradas «sin ubicación» no puede conocerlas
hasta entonces. Y *Ver la ruta* y *Armar la ruta* no cambiaron.

**No hay reglas nuevas que publicar.**

#### Para quien mantiene

- `js/data/map-provider.js`: `askRoute` es **una** pregunta (con `kept:
  false` no guarda nada); `askDrive` es el recorrido hasta dejarlo completo.
  Lo que no tiene camino se guarda en `aguila.roads.none` (`pairs` y `lost`,
  cada uno con hasta cuándo vale): 72 horas para «no hay camino», 6 para una
  respuesta que no fue ni camino ni razón. Un lugar se da por inalcanzable
  sólo cuando falla contra otro al que sí llega algún camino guardado.
  `roadTried` contesta por el tramo y por sus dos lugares.
- `js/lib/esri.js`: «No solution found» es `noroute` venga con el número que
  venga.
- `js/data/roads.js`: `measureDrives` usa `askDrive`: «Buscar el mejor
  orden» con una parada inalcanzable mide todo lo demás y dice «con tramos
  estimados», en vez de quedarse sin medir nada.
- `js/entregas/views/deliver.js`: `askRoads` (el recorrido, con espera que
  crece), `wantHere` y `roadTo(...).fromHere` (el camino desde la
  camioneta), y el aviso `ent-nav__unpinned`.
- `js/lib/route.js`: `dayView` recibe el orden de la ruta y coloca las
  paradas que sólo conoce el conteo; `unplacedOf`, `sameUnplaced`.
  `js/lib/packing.js`: `unplacedOn`.
- `tests/esri-fake.mjs` sabe contestar «sin solución» para un recorrido
  entero (`cut`) y «Error performing solve» (`broken`).
- 159 pruebas de unidad (10 nuevas) y `tests/e2e/caminos.e2e.mjs` (48
  comprobaciones): la cocina cuenta a todos, una parada inalcanzable no les
  cuesta el camino a las demás, el camino desde la camioneta, y las siete
  paradas del día —tres sin punto— entregadas una por una.

### Versión 98: cada caja con cinco menús, y su Inicio es el turno

Hasta ahora una caja era el mostrador (*Acción rápida*) y el Programador, y
nada más. La oficina pidió que quien atiende una caja tenga más a la mano, y
dijo exactamente qué: **cinco menús —Inicio, Libreta, Ranchos, Clientes y
Programador—**, un Inicio sencillo con el turno de esa caja, un botón de
*Acción rápida* en ese Inicio, y **nada cambiado en el panel de la oficina**.

#### Qué tiene una caja ahora

Después del PIN la caja abre en su **Inicio**, con el menú de la oficina a la
izquierda —los mismos nombres, los mismos iconos, el mismo orden— pero sólo
con sus cinco lugares:

| Menú | Qué es en una caja |
|---|---|
| **Inicio** | el turno abierto en *esa* caja: lo cobrado, en efectivo y en otras formas de pago, desde qué hora; cuántos pagos, cuántos clientes pagaron, el efectivo que debe haber y los otros movimientos; el botón **Acción rápida**; un menú sencillo (libreta, ranchos, buscar un cliente, registrar un cliente, programar un cambio); los pagos del turno, cómo pagaron y todo lo demás que se hizo |
| **Libreta** | la misma de la oficina |
| **Ranchos** | los mismos: sus ubicaciones, su gente, sus condiciones |
| **Clientes** | la lista y la ficha de cada persona |
| **Programador** | el mismo |

*Acción rápida* —la pantalla del mostrador— se abre desde Inicio y tiene
arriba un botón **Inicio** para volver. Al pie del menú, en todas las
pantallas, está quién atiende («María · Caja 1») y los dos botones de una
caja: **Bloquear** y **Cerrar turno**; los dos están también al final del
Inicio.

**Lo que el Inicio de una caja no tiene**, porque es el negocio y eso es de
la oficina: *Por cobrar*, los cuatro cuadros (*Cobrado hoy*, *Clientes
activos*, *Al corriente*, *Vencidos*), el aviso de facturas vencidas, la
gráfica de lo cobrado por día, *Cómo va la cartera* y *Quién debe*. Todo lo
que dice sale del turno de esa caja —sus recibos y su bitácora—, que es lo
mismo que ya decía la franja «Cobrado en este turno» del mostrador y lo que
imprime el corte. En una caja a la que la oficina le pide **contar el
efectivo al cerrar**, el Inicio tampoco dice cuánto debe haber en el cajón:
el conteo sigue siendo a ciegas.

**Lo que Clientes no tiene en una caja:** los avisos de arriba (*facturas
por emitir*, *clientes con pago vencido* y los otros dos de revisión), los
tres cuadros (*Activos*, *Deben*, *Al corriente*) y las listas que suman al
negocio. Quedan cuatro: *Todos*, *En pausa*, *Inactivos* y *Con
restricciones*. Cada renglón es el mismo de la oficina —con lo que debe esa
persona y si está vencida— y abre la misma ficha. Arriba, en lugar de
*Cobrar en la tienda* y *Cobranza*, está el rayo de *Acción rápida*.

**A dónde llega cada PIN.** Uno que empieza a trabajar —el primero del día,
o el que abre un turno nuevo— llega a Inicio. El que termina un descanso
vuelve a la pantalla que estaba (el bloqueo tapa, no cierra: sólo se cierra
lo que estaba a medio preguntar). Y una recarga con la caja abierta vuelve a
la misma pantalla sin pedir PIN, como antes.

#### La ficha de un cliente, tal cual — menos lo que la cuenta de una caja no puede

La ficha, el formulario, la factura y el recibo son los mismos archivos que
usa la oficina. En una caja les falta sólo lo que su cuenta no puede hacer en
la base de datos (las reglas son las de la versión 94; no cambiaron) o lo
que una caja nunca pudo:

- **Mensajes.** Ni el botón *Mensaje*, ni *Enviar mensaje*, ni *Enviar
  recordatorio*, ni «Avisarle por mensaje» al agregar una deuda o corregir un
  saldo: los chats son de la oficina. (Un cobro hecho en una caja tampoco
  mandaba mensaje; el recibo le llega a su app igual.)
- **El correo con el que entra a su app.** Se ve, y dice «El correo de acceso
  lo pone o lo cambia la oficina». El formulario de alta no lo pide.
- **El cuaderno de papel.** *Registrar un pago anterior* y *Traer saldo del
  cuaderno* no están, ni la pregunta «¿Ya venía pagando?» al dar de alta: son
  pagos que no entraron al cajón de esa caja.
- **Cancelar un pago.** El recibo se puede ver y reimprimir; para cancelarlo
  dice «Un pago se cancela en la oficina». El mostrador de una caja nunca
  tuvo cómo deshacer un cobro, y sigue sin tenerlo. Lo mismo *Repartir en sus
  quincenas* un pago que entró sin internet.
- **Eliminar** un cliente o un rancho.

Cualquiera de éstas se puede abrir para las cajas si la oficina lo quiere;
las tres primeras y las dos últimas necesitarían reglas nuevas.

#### Lo que la oficina apagó en una caja, apagado en todas sus pantallas

Los interruptores de *Cajas → Qué puede hacer* dejaron de ser sólo los
cuadros del mostrador. Con uno apagado, esa caja tampoco tiene el botón en la
ficha ni en la lista:

| Apagado | Lo que esa caja no tiene |
|---|---|
| *Historial de pagos* | el historial de pagos en la ficha |
| *Cambiar comidas*, *Cambiar días*, *Cambiar periodo*, *No puede comer* | al **editar** a alguien, esa parte del formulario se ve y no se puede cambiar («Apagado en esta caja: este cambio lo hace la oficina») |
| *Nueva farma*, *Nueva ubicación*, *Nuevo cliente* | los botones de registrar, y sus direcciones |
| *Pausar o reactivar* | la pausa en la lista, en el formulario y en su zona delicada |
| *Último día* | *Poner último día*, en la ficha, la lista y el formulario |
| *Agregar deuda* | *Agregar deuda* y *Quitar esta deuda* |
| *Corregir saldo* | *Corregir saldo* y *Corregir el monto* de una factura |
| *Programador* | el menú, el botón de Inicio, *Programar un cambio* en la ficha y los recordatorios |

Si la oficina cambia un interruptor con la caja abierta, el menú y la
pantalla que está abierta lo siguen en el momento.

#### El corte lo cuenta todo

- **Un cobro hecho desde la ficha o la lista es dinero de esa caja**: su
  recibo lleva la caja y el turno, igual que uno del mostrador, y entra en lo
  cobrado, en el efectivo que debe haber y en el corte.
- **Lo que se hace fuera del mostrador queda en la bitácora del turno**, con
  las mismas palabras que guarda *Movimientos*: un cambio de comidas, una
  nota, una ubicación nueva, un cliente dado de alta, una deuda, una pausa,
  una factura emitida, algo programado. Sale en «Otros movimientos» del
  Inicio, del cierre y del corte impreso, y en *Movimientos* a nombre de la
  caja (o de «María · Caja 1»).

**No hay reglas nuevas que publicar.** Todo lo de esta versión cabe en lo que
la cuenta de una caja ya podía leer y escribir.

#### Para quien mantiene

- `js/caja/main.js`: `TABS`, `registerRoutes()` (las direcciones de una caja;
  cualquier otra es Inicio), `enterPos({ keep })` (a dónde llega un PIN), el
  pie del menú (`railFoot`) y `paintTabs()`. `guard()` deja inertes también
  las hojas abiertas.
- `js/caja/home.js`: el Inicio de una caja, sumado con `shiftReport`.
- `js/data/station.js`: `allowed(key)` (en la oficina siempre sí; en una caja,
  lo que dice su interruptor) y `journal(entry)` (una línea en la bitácora
  del turno; nada en la oficina, y nada mientras un cuadro del mostrador
  escribe la suya).
- Las pantallas compartidas preguntan `caja()` (`js/lib/mode.js`) y
  `allowed()`; con las dos en «oficina» dibujan lo de siempre. **El panel de
  la oficina se comparó pantalla por pantalla** con la versión anterior, con
  los mismos datos: 46 pantallas y hojas —Inicio, Libreta, Ranchos, Clientes
  con sus menús, fichas, formularios, facturas, recibos, Programador, Acción
  rápida, Cobranza, Mensajes, Reportes, Cajas, Ajustes—, el mismo marcado en
  todas.
- `js/data/invoices.js`: `tillNow(author)` — un cobro lleva la caja de esta
  computadora aunque la pantalla no la nombre. `js/data/chat.js`: en una caja
  no se escribe en ningún chat. `js/data/store.js`: en una caja los recibos
  recientes se leen la primera vez que se abre la Libreta o Clientes
  (`wantRecentReceipts`) —la Libreta espera a que lleguen antes de decir
  «Sin pagos registrados» de nadie—, y «Reintentar» ya no la saca de su modo.
  `js/data/movements.js`: `setMovementEcho`.
- `js/ui/shell.js`: `configureShell({ foot })` y `setTabHidden`.
- 167 pruebas de unidad (8 nuevas, `tests/unit/station.test.mjs`: qué puede
  una caja y qué anota) y `tests/e2e/menus.e2e.mjs` (174 comprobaciones): un
  día de una caja por los cinco menús, lo que no tiene de la oficina, los
  interruptores, el bloqueo, el corte, una pantalla de 1024×768, en inglés, y
  el panel de la oficina con los mismos datos. `caja.e2e.mjs` y
  `tres-cajas.e2e.mjs` llegan al mostrador por el botón de Inicio.

### Versión 99: al empezar un turno, el Inicio ya está ahí

Dos detalles de la caja y cuatro pruebas corregidas. En la oficina, nada.

**El instante entre el teclado y el Inicio.** Desde la versión 98, el PIN que
empieza un turno lleva al Inicio de la caja. Pero el teclado se quitaba
primero y el Inicio se dibujaba un instante después —cuando el navegador
avisaba de que la dirección había cambiado—: en ese instante quedaba a la
vista, y en uso, la pantalla desde la que se cerró el turno anterior (el
mostrador, un rancho…), ya con el nombre de quien acababa de escribir su PIN.
En una computadora rápida no llega a verse; en una ocupada, sí. Ahora el
Inicio se dibuja **antes** de levantar el teclado, en el mismo paso
(`enterPos`, en `js/caja/main.js`), y se muestra desde arriba, no desde donde
la persona anterior lo dejó desplazado. Volver de un descanso sigue igual: la
pantalla que estaba, donde estaba.

**Las pruebas.** Salió porque `tests/e2e/tres-cajas.e2e.mjs` falló una vez
entre muchas: miraba la pantalla justo en ese instante y tomaba el mostrador
del turno anterior por el nuevo. Ahora mira de una sola vez, y por la
dirección tanto como por lo dibujado; y ella y `menus.e2e.mjs` comprueban qué
hay en pantalla en el instante exacto en que se va el teclado (son ahora 140 y
177 comprobaciones). Aparte, `menus.e2e.mjs` fallaba dos comprobaciones entre
la 1:00 y la 1:59, de día y de noche: el Inicio dice «Abierto desde las 11:40
a.m.» y, a la una, «desde **la** 1:05 p.m.» —eso lo hace la app desde hace
mucho (`js/lib/i18n.js`)—, y la prueba sólo daba por buena la primera forma.

Y `tests/e2e/worker.e2e.mjs` falló una vez por algo que no es de la app: la
biblioteca de Firebase, cada vez que se le cae una conexión, le pide a Google
una imagen de un pixel (`www.google.com/images/cleardot.gif`) para saber si
hay red —sin señal, cada pocos segundos—. El arnés de las pruebas las
rechazaba, sin anotarlas, mientras no había señal; pero una que caía en el
instante en que la señal volvía quedaba anotada como «una dirección que pidió
la app», y la prueba, que no admite ninguna fuera de los mapas, fallaba. Ahora
el arnés la reconoce y la contesta como lo haría internet
(`tests/e2e/harness.mjs`); cualquier otra dirección sigue contando.

Y `tests/e2e/descanso.e2e.mjs`, también una vez: una computadora que arranca
sin internet muestra «Inicio» unos 50 milisegundos antes de terminar de leer
de su disco a los clientes que recuerda (medido: a los ~250 y a los ~300 ms
de abrir), y la prueba preguntaba cuántos tenía en cuanto veía la palabra.
Ahora espera a que la app diga que ya los leyó.

Las cuatro salieron de correr la tanda completa una y otra vez; ninguna era un
fallo de la app, y la única que señalaba algo de verdad —el instante del
teclado— quedó arreglada en la app y no sólo en la prueba.

### Versión 100: las etiquetas avisan que no habrá servicio el 25 de diciembre ni el 1 de enero

El 25 de diciembre y el 1 de enero la cocina no manda comida, y hay que decirlo
donde lo lea todo el mundo: en la etiqueta. Desde esta versión **cada etiqueta
que imprime Empaque** —la de cada persona, la de cada bolsa y la especial—
lleva un recuadro que dice **NO HABRÁ SERVICIO · 25 DE DICIEMBRE Y 1 DE
ENERO**, en español, entero y sin cortar. Cómo se imprime, cuándo y con qué
botones no cambió en nada: es la misma etiqueta con el aviso encima. Los
detalles están en [Las etiquetas que salen solas](#las-etiquetas-que-salen-solas).

- En la etiqueta de **cada persona** va en el blanco que siempre hay entre su
  nota y el pie: el nombre, la farma, las preferencias, la nota, el QR y el pie
  quedan donde estaban y del tamaño que tenían (medido, renglón por renglón).
- En la de **la bolsa** va junto a EL ÁGUILA. Una franja a todo lo ancho le
  quitaba a la farma casi una quinta parte de su tamaño; ahí, una décima, y
  sólo a los nombres cortos, que estaban a su tamaño más grande.
- En la **especial** va bajo los nombres, a todo lo ancho, y la farma, las
  casas y los nombres bajan juntos sólo lo que haga falta para que quepa. Si
  son tantos nombres que no caben sobre el recuadro, el aviso deja el recuadro
  por una raya —y sigue entero— antes que cortar un nombre.
- **Se quita solo**: del 25 al 31 de diciembre dice sólo el 1 de enero, y desde
  el 1 de enero las etiquetas vuelven a ser, letra por letra, las de antes
  (comprobado contra la versión anterior).
- Es **sólo el aviso**. Para la app esos dos días siguen siendo días normales:
  las libretas y las listas de empaque muestran a la gente de siempre, y lo que
  se cobra en el periodo no cambia.

- **El aviso nunca le cuesta a nadie su etiqueta.** Si algo del aviso fallara
  al acomodarlo, la etiqueta sale de todos modos, sin él y como es en un día
  cualquiera.

Hay una prueba nueva, `tests/e2e/etiquetas.e2e.mjs` (105 comprobaciones): manda
las etiquetas a la impresora como lo hace la pantalla de empacar y las mide en
ese instante —el aviso entero, dentro del margen, sin tapar nada; nada movido
en la de cada persona; todos los nombres completos en la especial; una
etiqueta, una página de 100 × 50 mm; ninguna alergia impresa—, día por día
hasta que el aviso desaparece, y rompiéndole a propósito la medida al aviso
para ver que las etiquetas salen igual. Y `tests/unit/closed-days.test.mjs`
para las fechas.

---

## Cómo está organizado

```
index.html            el panel; todo lo demás se monta con JavaScript
empaque.html          la puerta de la cocina: el mismo código, otra entrada
caja.html             la puerta de una caja: sus cinco menús y el mostrador
sw.js                 service worker: cachea el shell para trabajar sin señal
manifest.webmanifest  instalable en el teléfono
empaque.webmanifest   la app de empaque, con su propio icono y su propio nombre

css/
  tokens.css          color, tipografía, espacio, sombras
  base.css            reset, barra superior, barra de pestañas, utilidades
  components.css      tarjetas, botones, formularios, hojas, avisos
  screens.css         patrones de pantalla: chat, línea de tiempo, ruta

js/
  app.js              arranque, sesión y rutas
  firebase.js         SDK de Firebase (CDN) y configuración del proyecto
  lib/
    dom.js            constructor de elementos `h()` — 100 líneas, sin framework
    router.js         router por hash
    dates.js          días como "YYYY-MM-DD", formato en español
    billing.js        ciclos quincenales, vencimientos, estados de factura
    format.js         dinero (CAD), números, teléfonos, iniciales
    model.js          estados de entrega, métodos de pago, respuestas rápidas
    icons.js          set de iconos SVG
    mode.js           por cuál de las puertas se abrió la app: panel, cocina o caja
    caja.js           las cajas, sin base de datos: la cuenta de la computadora,
                      el revoltijo del PIN, los permisos y la cuenta de un turno
    packing.js        el orden en que se empaca —ubicación por ubicación—,
                      las bolsas de cuatro de una misma casa y los permisos
                      de cada quien en la cocina
    board.js          el tablero de hoy: medias, completas y lo que no
                      pueden comer, contado cliente por cliente
    qr.js             códigos QR, escritos aquí: sin paquetes y sin internet
    closed-days.js    los días que la cocina no sirve, y lo que cada etiqueta
                      dice de ellos mientras faltan
  data/               una capa por colección de Firestore
    session.js  staff.js  pricing.js  farms.js  clients.js
    deliveries.js  invoices.js  receipts.js  chat.js
    cycles.js         quincenas cerradas sin facturar y saldos del cuaderno
                    — una sola implementación para Clientes y Cobranza
    store.js          escuchas compartidas del panel
    cajas.js          las cajas, sus computadoras y sus turnos
    station.js        la caja que es esta página, cuando lo es
  caja/               la app de una caja: arranque, puerta, teclado, su Inicio
                      (el turno) y el cierre
  ui/                 shell, kit de componentes, hojas, chat
    print.js          recibos, reportes y etiquetas, por el diálogo del navegador
    label.js          las etiquetas de 100 × 50 mm: la de cada comida de
                      cada persona, la de cada bolsa —farma y ubicación— y
                      la especial, con la gente escogida; y en todas, el
                      aviso de un día sin servicio
    special-label.js  Etiqueta especial: tocar a quién lleva una bolsa
    day-board.js      el tablero de hoy, en la computadora de la cocina
    sortable.js       ordenar una lista arrastrando, o con el teclado
  screens/            una pantalla por archivo
```

### Decisiones que conviene conocer

**Los días son cadenas, no marcas de tiempo.** Una entrega ocurre el *martes*,
no a las 19:00 UTC. Guardar `2026-08-19` elimina los errores de zona horaria
entre el teléfono de la cocina y el del rancho.

**Los ids son deterministas.** Una factura es `clientId_inicioDePeriodo`, así que
volver a facturar un periodo deja la factura que ya existe —con sus pagos y
correcciones— en vez de duplicarla, y por eso emitir dos veces nunca cobra dos
veces.

**Se factura a todos los clientes activos.** El plan es una suscripción: quien
está en el plan debe la quincena. Quien no deba cobrarse se pone **en pausa**,
que es un toque en su renglón. Antes se facturaba sólo a quien tenía entregas
registradas; sin ruta esa compuerta no existe, y la pausa la sustituye.

**Cada pausa queda anotada con su día**, y lo que cuenta es cómo estaba la
persona **el primer día de cada quincena**, igual que cuando empieza o
termina: la quincena que empezó comiendo se le factura aunque la pausen
después; la que empezó con ella en pausa, no, aunque luego la reactiven. Así,
quien se fue tres semanas y regresa no paga las quincenas que no comió, y a
quien pausan justo después de terminar su quincena no se le olvida cobrar esa.
Quien ya estaba en pausa antes de que existiera esta anotación se trata como
siempre: no se le factura nada mientras siga en pausa.

**El cobro es aritmética, no calendario.** Cada rancho tiene una fecha ancla y
el periodo *i* va de `ancla + 14i` a `ancla + 14i + 13`. Cualquier fecha cae en
exactamente un periodo sin tabla de horarios ni tarea programada.

**Se cobra lo servido, nunca lo que viene.** Una quincena se puede pagar desde
su último día (`isPayable`), y no antes. La factura de la quincena que se acaba
de servir casi siempre se emite en el momento del pago y queda saldada; la de
la quincena en curso no existe todavía, y si existe no cuenta en el saldo.

**Un pago puede saldar varias quincenas ya servidas.** El dinero se aplica de la
más vieja a la más nueva y todo queda en un solo recibo. Nunca más de lo que se
debe: lo que sobraría iría a una quincena que no se ha servido. Ocurre dentro de
una transacción, porque el efectivo ya está en el cajón cuando el código corre:
o se aplica completo o no se aplica.

**Los pagos se registran en transacción.** Dos personas cobrando al mismo cliente
desde dos aparatos leerían ambas `paid: 0`; la transacción impide que el segundo
registro borre el primero.

**Los recibos no se editan ni se borran.** Nunca, ni por un administrador. Un
cobro equivocado se cancela desde la factura y eso escribe un segundo recibo en
negativo, como se corrige un libro de caja. Los dos quedan a la vista de las dos
partes; hacer desaparecer el primero sería la única versión imposible de
verificar después.

**El estado de cada cliente se deriva una sola vez.** Antes cada pantalla
volvía a calcularlo — una preguntaba «¿debe?», otra «¿está vencido?», una
tercera contaba a la misma gente para un filtro. `clientState()` lo resuelve
una vez, así que el renglón, su etiqueta, el filtro y la cuenta de ese filtro
no pueden contradecirse.

**La factura guarda su propia aritmética.** No sólo el total: el precio del
plan, el ajuste, los días y las comidas con que se calculó, y el precio por
comida usado. Cambiar la lista de precios no puede reescribir nada de eso, y
dentro de un año la factura sigue pudiendo contestar «¿por qué este número?»
sin la lista con la que se emitió.

**`paidThrough` se guarda porque el saldo no alcanza.** Un saldo en cero no dice
si la quincena que acaba de terminar ya pasó por la caja o todavía no se le
factura. Saberlo leyendo el historial de facturas costaría una consulta por
cliente; un campo lo resuelve en cero. Es siempre el último día de una quincena
ya servida (`isCovered` compara contra el final de la quincena).

**El estado de la factura se calcula al leer.** «Vencido» depende de la fecha de
hoy, así que se deriva en cada render. Lo único que se guarda es `settled`, un
booleano, porque Firestore no puede comparar dos campos en una consulta y es la
única forma de preguntar «¿quién debe?» en una sola lectura.

**Persistencia sin conexión activada.** La cocina abre el panel donde hay poca
señal; la app abre y muestra lo último que sabe, y lo que se escriba sobrevive
hasta que vuelve la conexión.

---

## Modelo de datos

```
staff/{correo}                   -- quién puede entrar al panel
  email, name, addedByName, addedAt, lastSeenAt
  role                           -- 'panel' (o nada) | 'cocina': Solo cocina,
                                    que el panel manda a /empaque

clientEmails/{correo}            -- a qué cliente pertenece ese correo
  clientId, clientName

config/bootstrap                 -- quién fue el primer administrador
  ownerUid, ownerEmail, at       -- se crea una vez y nunca se modifica

users/{uid}                      -- sólo datos personales; no otorga nada
  name, email, phone

config/business                  -- lo que va en el encabezado de un recibo
  name, address, city, phone, email, footer
  appUrl                         -- a dónde lleva el QR de las etiquetas

config/pricing                   -- la lista de precios de todo el negocio
  tiers [{ mealsPerDay, price }] -- precio de UNA QUINCENA en cada plan
  referenceDays                  -- días de servicio que cubre ese precio (12)
  extraMealPrice                 -- lo que suma o resta una comida (6.25)
  updatedAt, updatedByName

farms/{farmId}                   -- el lugar y lo acordado con él
  name, contactName, phone, address, notes
  status       'active' | 'paused' | 'inactive'
  locations    [{ id, name }]    -- Casa 1, Bloque Norte, Invernadero 3
  deliveryWindow, graceDays
  deliveryDays [0-6]             -- 0 = domingo
  cycleAnchor  'YYYY-MM-DD'      -- inicio del ciclo quincenal
  defaultMealsPerDay             -- valor inicial al registrar a alguien

clients/{clientId}               -- una persona que come
  name, phone, email, notes
  tags        ['sin pollo', …]   -- alergias; NUNCA se imprimen
  preferencias ['sin picante',…] -- lo que pidió; esto sí sale en la etiqueta
  notaDelDia                     -- una línea, solo para un día
  notaDelDiaOn 'YYYY-MM-DD'      -- el día que le toca; por eso se borra sola
  farmId, farmName               -- obligatorio
  locationId, locationName       -- obligatorio
  mealsPerDay                    -- su plan; de ahí sale su precio base
  deliveryDays [0-6]             -- SU semana; el rancho sólo da el valor inicial
  extras      { '6': 1 }         -- comidas extra por día de la semana
  status       'active' | 'paused' | 'inactive'
  statusLog   [{ on, status, was, at, tag, by, auto, prog }]
                                 -- cada cambio de estado con su día; `was` es
                                    cómo estaba antes (lo lee la facturación)
  planLog     [{ until, mealsPerDay, deliveryDays, extras, at }]
                                 -- el plan que tuvo, y hasta qué día: con ese
                                    se cobra una quincena que cerró antes
  paidThrough  'YYYY-MM-DD'      -- último día de la última quincena pagada; nunca uno por venir
  finalPaid    'YYYY-MM-DD'      -- fin de la última quincena que pagó al irse
                                    (aunque después se haya quedado)
  advanceFixedOn 'YYYY-MM-DD'    -- cuándo se revisó un pago que quedó por adelantado
  deliveryWindow, cycleAnchor, graceDays
                                 -- copiados del rancho, y se siguen heredando

invoices/{clientId_YYYY-MM-DD}
  clientId, clientName, farmId, farmName, locationName
  periodStart, periodEnd, dueDate
  mealsPerDay                    -- el plan con el que se emitió
  amount                         -- total de la quincena, congelado
  planPrice, adjustment          -- de qué se compone ese total
  plannedDays, plannedMeals      -- la semana con la que se calculó
  extras, extraMeals, mealPrice  -- las comidas extra y a qué precio
  meals                          -- comidas que cubre la quincena
  fromNotebook                   -- true si viene del cuaderno, no de una ruta
  notebookPaid                   -- true: en $0, sólo dice que esa quincena ya
                                    estaba pagada en el cuaderno
  fromAdvanceFix                 -- true si la emitió la corrección de un pago adelantado
  fromStatusReview               -- true si se facturó al contestar un cambio de estado
  paid, settled
  payments [{ amount, method, date, reference, note, byName, receiptId, at,
              movedFrom, movedOn,   -- movedFrom: la factura donde quedó por adelantado
              ahead, final }]       -- final: su última quincena, pagada al irse

receipts/{receiptId}             -- se escribe una vez y nunca se toca
  folio        'R-260821-WPUF'
  clientId, clientName, farmId, farmName, locationName
  amount                         -- negativo si es una cancelación
  method, reference, note, date
  applied [{ invoiceId, periodStart, periodEnd, amount,
             ahead, final }]     -- ahead: quedó a cuenta de una quincena en curso
  unapplied                      -- lo que quedó a cuenta sin quincena donde ponerlo
  balanceAfter
  created ['id', …]              -- las facturas que este pago escribió
  paidThroughWas                 -- «pagado hasta» antes de este pago
  finalPaidWas                   -- lo mismo para `finalPaid`, si lo movió
  setCycleTo, cycleWas { anchor, setOn }
                                 -- si fijó el día de pago: a cuál, y cuál era.
                                    Con estos tres, cancelarlo lo deshace todo
  reversalOf                     -- folio que cancela, si aplica
  takenByName, takenByUid, at

config/packing                   -- cómo se reparte el empaque
  lines [{ id, name, placeIds, farmIds }]
                                 -- exactamente dos libretas
    placeIds ['f1:loc_a', 'f1:'] -- "farma:ubicación"; vacío = sin ubicación
    order    ['f1:loc_c', …]     -- el orden de empaque, ubicación por
                                    ubicación. Vacío = el de siempre. Lo que no
                                    está aquí entra después de su farma
    farmIds  ['f1']              -- la forma vieja: la farma entera. Se sigue
                                    leyendo, y el primer guardado del selector
                                    la convierte en placeIds
  autoPrint                      -- si la etiqueta sale sola al avanzar
  boardSeen { day, at, by,       -- lo que decía el tablero la última vez que
    plates, plan ['id:comidas'] }   alguien lo vio, para avisar qué cambió
  updatedAt, updatedByName

  Una ubicación que no está en ninguna libreta, de una farma que está en una
  sola, se empaca en esa (después de las otras de su farma) sin estar escrita
  aquí; «Está bien ahí» u ordenar la libreta la escriben.

scheduled/{id}                   -- el Programador: un cambio para su día
  kind                           -- meals | days | location | diet | info |
                                    status | start | farm | place | charge |
                                    payment | balance | reminder
  on, until                      -- el día que se hace; el último día con el
                                    cambio (opcional), regresa al siguiente
  clientId, clientName, farmId, farmName
  value { … }                    -- lo que pone
  state                          -- pending → active (espera su «hasta») →
                                    done; o cancelled, failed, remind
  before, applied                -- lo que había y lo que puso, para regresar
                                    sólo lo que nadie tocó
  result { text, skipped }, error
  createdAt, createdByName, appliedAt, appliedByName, doneAt

movements/{id}                   -- Movimientos: un cambio que se escribiría
                                    encima (comidas, notas, días, ubicación,
                                    datos, farmas, precios, Programador);
                                    nunca se cambia ni se borra
  kind                           -- pago | deuda | comidas | nota | nocome |
                                    ubicacion | datos | estado | alta |
                                    mensaje | programado | farma
  text                           -- lo que pasó, en palabras («Comidas al
                                    día: 1 → 2»), hasta 500 letras
  clientId, clientName, farmId, farmName
  by                             -- quién lo hizo (la oficina, quien está
                                    sentado en la cocina, «Programador»)
  day, ms, at                    -- el día y el momento

  Pagos, deudas, altas, pausas y mensajes no se copian aquí: Reportes los lee
  de donde ya están (receipts, invoices, clients.createdAt, statusLog, y los
  mensajes de todas las conversaciones de una vez).

packers/{packerId}               -- cada persona que trabaja en la cocina
  name, pin, active              -- el PIN es una etiqueta, no una contraseña
  can { pack, newFarm, week,     -- qué botones ve en la cocina. Sin nada
        meals, diet, newClient,     guardado, todo vale sí: así quien ya
        status, lastDay }           existía sigue pudiendo todo. Se guardan
                                    las ocho; una que falta vale lo mismo
                                    que las demás si todas son sí, y no si
                                    alguna es no
  createdAt, updatedAt, updatedByName

packRuns/{YYYY-MM-DD_lineId}     -- una libreta, una mañana; nunca se borra
  date, lineId, lineName
  packerId, packerName           -- quien la abrió
  packerNames [nombres]          -- las dos, si la mañana cambió de manos
  farms, people, plates          -- el tamaño del trabajo al empezar
  packed                         -- por dónde iba
  done, startedAt, finishedAt, updatedAt

deliveryAccounts/{correo}        -- qué cuentas son teléfonos de entregas
  email, code, label, account ('ready' | 'missing'), addedByName, addedAt

couriers/{sha256 del PIN}        -- quién entrega, como lo ven los teléfonos
  packerId, name, lineId, canRoute   -- el PIN mismo se queda en `packers`

packers/{id}.delivery            -- lo mismo, del lado de la oficina
  enabled, lineId, canRoute, code

farms/{id}.geo                   -- el punto de cada ubicación de la farma
  {locationId | '_'}: { lat, lng, acc, at, by }
farms/{id}.fromDelivery          -- true: la anotó un repartidor en el camino

routes/{lineId}                  -- el orden en que se recorre una libreta
  order [farmId:locationId], extra [...], roundTrip
  recorded { at, by, runId, order }      -- como se recorrió
  optimized { at, source, m, s, fromM, fromS }
routes/base                      -- kitchen: el punto de donde salen
routes/maps                      -- la clave de la cocina con su proveedor de mapas (opcional)
  esriKey, expires, credit       -- la escribe la oficina; la leen los teléfonos

routeRuns/{id}                   -- un recorrido, parada por parada
  lineId, lineName, day, by, startedAt, finishedAt, kitchen, points [...]

placeNotes/{farmId:locationId}   -- la nota rápida de los repartidores, por parada
  key, farmId, locationId, text, at, by

roadLegs/{desde>hasta}           -- el camino entre dos lugares, como se recorrió
  from, to                       -- 'kitchen' o la clave de la parada
  line                           -- el trazo, comprimido (polyline, 5 decimales)
  m, s, at, by, day

deliveryDays/{día}_{lineId}      -- la entrega de una libreta en un día
  load { parada: { people, plates, bags } }, totals, loadAt, loadBy
                                 -- lo que contó la cocina (la escribe el panel)
  notes { parada: [{ name, text, today }] }
                                 -- la nota de la oficina de quien come ahí hoy
  unplaced [{ farm, place, people }]
                                 -- quién tiene pedido hoy y no está en ninguna
                                 -- libreta: nombres de lugares y un número
  courier { name, packerId }, startedAt, finishedAt
  done { parada: { at, by, lat, lng, acc } }   -- lo que hizo el teléfono

deliveryDays/ahead_{lineId}      -- lo que esa libreta lleva los siete días que siguen
  kind: 'ahead', lineId, lineName
  from                           -- el día en que se contó
  days { 'AAAA-MM-DD': { stops, people, plates, bags } }, at, by
                                 -- lo escribe el panel; el teléfono sólo lo lee

cajas/{id}                       -- una caja de la tienda, como la lleva la oficina
  name, pin, active
  autoLock (minutos; 0 = nunca), askFloat, askCount
  can { history, meals, week, … }  -- lo que se ve en su pantalla
  device { email, byName, at } | null   -- en qué computadora está

cajaKeys/{id}                    -- lo que se le da a la computadora de esa caja
  name, active, autoLock, askFloat, askCount, can
  check (sha256 de su PIN), len  -- el PIN mismo se queda en `cajas`
  hold                           -- su PIN empieza el de alguien: espera la ✓
  people [{ id, name, check, len, hold? }]
                                 -- quién la abre con su propio PIN: una
                                 -- revoltura de cada uno para esta caja

packers/{id}.caja                -- esa persona, en las cajas
  enabled, cajaIds []            -- sin cajas nombradas: todas

cajaAccounts/{correo}            -- qué cuentas son cajas, y cuál
  email, cajaId, cajaName, addedByName, addedAt

cajaShifts/{id}                  -- un turno de una caja
  cajaId, cajaName, day, status ('open' | 'closed')
  openedAt, openedMs, float      -- el fondo, o null si no se pregunta
  openedByName, openedById       -- quién lo abrió, si fue con su propio PIN
  lockedMs                       -- mientras está bloqueada
  log [{ k, what, who, ms, by? }] -- lo que se hizo: abrir, bloquear, cada
                                 -- acción; `by` es quién estaba en la caja
  closedAt, closedMs, closedBy ('caja' | 'office'), closedByName
  counted                        -- el efectivo contado, o null
  totals { collected, cash, other, payments, clients, cancelled,
           byMethod [...], expected, difference, actions, breaks, … }

receipts/{id}.cajaId, .cajaName, .shiftId
                                 -- en los recibos que cobró una caja

conversations/{clientId}
  clientName, lastMessage, lastAt, lastSenderRole
  unreadAdmin, unreadClient, adminReadAt, clientReadAt
  members [uid]

conversations/{clientId}/messages/{id}
  text, kind ('text' | 'system'), senderUid, senderName, senderRole, at
```

**Las condiciones se copian a propósito.** Un cliente lleva su precio y sus días
encima en vez de consultarlos en su rancho: su app lee un solo documento y lo
tiene todo, y las reglas de seguridad siguen siendo una comparación de id. El
costo es que cambiar las condiciones del rancho tiene que reescribir a su gente
—`applyTermsToClients` lo hace por lotes— y es un costo que se paga rara vez.

**El nombre viaja con el id.** La ruta agrupa cientos de paradas por ubicación
en un teléfono con una barra de señal; hacerlo requeriría leer todas las fichas.
Por eso cada entrega carga `farmName` y `locationName` además de los ids.

---

## Seguridad

Las reglas en `firestore.rules` descansan en tres cosas:

- **La identidad es el correo, y las dos listas las escribe el panel.**
  `staff/{correo}` decide quién entra al panel; `clientEmails/{correo}` decide
  quién es cada quien. Ninguna de las dos la puede escribir quien no es ya
  administrador, así que nadie se otorga nada a sí mismo.
- **Cada quien ve sólo lo suyo.** Firestore evalúa las reglas contra cada
  documento que devolvería una consulta, así que una consulta sin
  `where('clientId', '==', <el suyo>)` simplemente falla. No es el código de la
  app el que limita al cliente: es la regla.
- **Trabajar en el mismo rancho no da acceso a nadie.** Dos personas de Casa 1
  comparten exactamente un documento —el del rancho, que sólo se lee— y nada
  más: ni la ficha, ni la factura, ni el chat del compañero.
- **Los permisos de la cocina no son reglas.** El PIN y lo que cada quien
  puede hacer viven en `packers` y los aplica la pantalla, sobre una cuenta
  compartida que es de administrador. Las reglas no saben quién está sentado.
- **Un teléfono de entregas no es del equipo.** Su cuenta está en
  `deliveryAccounts`, no en `staff`: lee las farmas, la ruta y la entrega del
  día, y escribe sólo puntos, una ubicación nueva, la ruta y sus paradas
  marcadas. Clientes, cobros, mensajes, reportes y PIN le son negados por la
  base de datos, no por la pantalla (ver *Versión 87: Entregas*).
- **Una caja tampoco es del equipo.** Su cuenta está en `cajaAccounts`: lee y
  escribe lo que el mostrador necesita —farmas, clientes, cuentas, recibos,
  lo programado— y nada de la oficina: ni el equipo, ni los PIN, ni los
  mensajes, ni los ajustes; no borra personas, farmas ni recibos, y cada
  recibo suyo lleva el nombre de su caja, que la regla comprueba. La cuenta
  de quien la activa nunca se queda en esa computadora (ver *Versión 94*).
- **El dinero es de un solo sentido.** Los clientes leen `invoices`, `receipts`
  y `deliveries`; sólo la cocina escribe. Un mensaje enviado y un recibo emitido
  no se editan ni se borran, ni siquiera por un administrador.

### Vincular una cuenta a una persona

No hay paso de vinculación. Cuando la cocina registra a alguien con un correo,
se escribe `clientEmails/{correo} -> clientId`, y las reglas consultan ese
documento cuando esa persona entra. El cliente no reclama nada ni canjea nada:
que la cocina escriba el correo **es** la autorización, y cambiarlo mueve el
acceso con él.

### Probar las reglas

Una regla puede leerse bien y estar mal, así que están probadas contra el
emulador:

```sh
cd tests/rules
npm install      # sólo la primera vez
npm test
```

410 pruebas cubren lo que cada quien puede y no puede hacer: que un cliente no
alcance a otro —ni siquiera al de su misma ubicación—, que no pueda tocar sus
facturas, la lista de precios ni las condiciones de su rancho, que nadie se
agregue solo a `staff` ni reapunte su correo, que un recibo no se pueda editar
ni borrar, que la primera cuenta se pueda reclamar exactamente una vez, que
un teléfono de entregas no lea ni escriba nada de la oficina, y que una caja
haga el trabajo del mostrador y nada más. Ver `tests/rules/README.md`.

### Las otras pruebas

```sh
node --test tests/unit/*.test.mjs        # la aritmética de las rutas, el camino aprendido, el proveedor de mapas, el PIN, la lista del service worker, la descripción del mapa que gira, las cajas y la cuenta de un turno, lo que sigue en la semana y las casas de una libreta
tests/e2e/run.sh etiquetas.e2e.mjs       # las etiquetas de la cocina, medidas como salen: el aviso de un día sin servicio, entero y en su lugar
tests/e2e/run.sh caja.e2e.mjs            # las cajas, de punta a punta: la oficina las registra, una computadora se activa, PIN, cobrar, historial, bloqueo, corte
tests/e2e/run.sh tres-cajas.e2e.mjs      # tres cajas en tres computadoras, y cada persona con su PIN de seis dígitos
tests/e2e/run.sh menus.e2e.mjs           # los cinco menús de una caja: Inicio, Libreta, Ranchos, Clientes y Programador, lo que no tienen de la oficina, y la oficina igual que antes
tests/e2e/run.sh entregas.e2e.mjs        # la app de entregas, de punta a punta
tests/e2e/run.sh descanso.e2e.mjs        # un día sin entregas: domingo, un sábado en que sale una sola libreta, lunes antes de abrir la cocina
tests/e2e/run.sh mapas.e2e.mjs           # la clave de Esri: satélite, caminos y mejor orden por carretera
tests/e2e/run.sh caminos.e2e.mjs         # el camino a cada parada aunque a una no llegue el mapa, el camino desde la camioneta, y ninguna parada fuera de la lista
tests/e2e/run.sh gira.e2e.mjs            # el mapa que gira: cuándo se usa, hacia dónde mira, y cuándo entra el de antes
tests/e2e/run.sh panel.e2e.mjs           # Entregas desde el panel
tests/e2e/run.sh oldrules.e2e.mjs        # con las reglas anteriores todavía publicadas
tests/e2e/run.sh english.e2e.mjs         # lo mismo en inglés: nada se queda en español
tests/e2e/run.sh worker.e2e.mjs          # sin señal: lo que el teléfono guarda, y el cambio de una versión a la otra
```

Las de `tests/e2e` abren las páginas reales en un navegador (Playwright), con
el SDK real de Firebase y las reglas reales, contra los emuladores de
Firestore y Authentication. El proyecto es ficticio (`demo-aguila`) y toda
dirección que no sea esta máquina se bloquea: una prueba no puede tocar los
datos de nadie. Necesitan `npm install` en `tests/rules` (de ahí salen los
emuladores y el SDK) y Playwright con Chromium. El proveedor de mapas tampoco
es el de verdad: sus direcciones las contesta uno simulado
(`tests/esri-fake.mjs`) que conoce una clave buena, una que no reconoce y una
creada sin el permiso de rutas, y que apunta cada pregunta que recibe.

Cada guion toma el día al arrancar, y las páginas lo leen de su propio reloj:
uno que cruza la medianoche de la cocina ve dos días —un turno de caja
«abierto desde ayer», una ruta «de otro día»— y falla sin que nada esté mal.
Por eso uno que empezaría en los últimos diez minutos del día espera al día
siguiente antes de empezar (`clearOfMidnight` en `tests/e2e/harness.mjs`).

Tampoco el servicio de calles del mapa que gira. En todas las pruebas menos
las que tratan de él, los teléfonos son teléfonos a los que se les dijo que
usaran el mapa de antes (el interruptor del menú): así siguen probando ese
mapa, que es el que entra cuando el otro falta. En `gira.e2e.mjs` y en parte
de `worker.e2e.mjs` contesta un OpenFreeMap simulado (`tests/ofm-fake.mjs`),
con cuadros de verdad —dos calles que se cruzan, una con nombre— para que el
programa del mapa haga aquí todo lo que hace allá.

**Una rareza del emulador, para quien escriba pruebas nuevas.** Si la oficina
*crea* un documento que un teléfono está escuchando (uno que todavía no
existía, como `routes/maps` la primera vez que se guarda una clave) en el
mismo instante en que ese teléfono escribe algo suyo, el emulador de
Firestore puede entregarle al teléfono los dos cambios en desorden; la
biblioteca de Firebase da entonces por «atrasado» el documento nuevo y lo
descarta (en su registro: *Ignoring outdated watch update*), y el teléfono no
lo ve hasta que vuelve a cambiar. Pasa una de cada varios cientos de veces,
con cualquiera de los dos mapas, y sólo aquí: la base de datos de verdad
entrega los cambios en orden. Por eso `gira.e2e.mjs` espera a que la parada
recién confirmada haya llegado a la oficina antes de que la oficina guarde la
clave; una prueba nueva que haga escribir a los dos lados a la vez debe hacer
lo mismo.

Todas corren con el service worker apagado —así ven los archivos como están
en el disco, nunca una copia guardada— menos `worker.e2e.mjs`, que trata
justo de él: abre la app de entregas como un teléfono de verdad, comprueba
que la primera vez se guarda completa (los dos mapas incluidos), que los
cuadros del mapa ya vistos salen del teléfono y no se vuelven a pedir —los de
imágenes y los de formas, estos aunque OpenFreeMap los cambie de carpeta—,
que **sin señal** la app abre, dibuja el mapa de esa ruta y confirma una
parada que llega a la oficina cuando vuelve la señal, y que la versión nueva
releva a la anterior sin dejar nada de ella ni tocar lo guardado de los mapas.

---

## Para que nunca se detenga

**Sin internet, o con la base de datos sin contestar**, la cocina sigue:

- **Cobrar** entra siempre: el pago se guarda entero, con su recibo y folio,
  marcado *Por revisar*, y se sube solo al volver la conexión. Luego, con
  internet, **Repartir en sus quincenas** lo pone donde va.
- **Pausar, reactivar, cambiar comidas o días, dar de alta** y guardar la ficha
  terminan en segundos: el cambio queda en esa computadora y se sube solo.
  Dar de alta *con correo* sí pide internet, para no quitarle la app a otra
  persona con el mismo correo; sin correo se puede, y el correo se agrega luego.
- **Empacar** sigue con la lista que ya tiene la computadora, con un aviso
  amarillo arriba. *Terminar* regresa al menú en seguida.
- Lo que sí espera a la conexión: cancelar un pago, corregir un saldo y
  repartir un pago por revisar. Y una computadora que abre el sistema por
  primera vez necesita internet para traer la lista.

**No cerrar el navegador a la fuerza ni borrar sus datos** mientras haya algo
sin subir: lo guardado sin conexión vive en ese navegador hasta que sube.

**El límite diario de Firebase.** El proyecto está en el plan **Blaze** (pago
por uso): no hay un límite diario que lo detenga. Cada día sigue incluyendo
50,000 lecturas y 20,000 escrituras sin costo, y sólo se paga lo que pase de
ahí, centavos a este tamaño. (En el plan gratuito, *Spark*, al pasarse
Firestore deja de contestar hasta el día siguiente: no hay que volver a él.)

1. En Google Cloud → **Facturación → Presupuestos y alertas**, un presupuesto
   (por ejemplo $10 al mes) con aviso por correo. No detiene nada; avisa si
   algo se dispara.
2. En Firestore → **Recuperación ante desastres**: activar la recuperación de
   un momento dado (7 días) y **respaldos diarios**. Así un error de alguien se
   puede deshacer.
3. En Firestore → **Uso** se ve cuántas lecturas se van por día.
4. Que la tarjeta de la cuenta de facturación esté vigente: si Google no puede
   cobrar, con el tiempo suspende el proyecto.

**Netlify.** El sitio no tiene compilación, así que gasta muy poco. En los
planes nuevos por créditos cada publicación a producción cuenta: conviene
juntar cambios y revisar el uso en Netlify → *Billing*.

**Lo que no se puede perder.** Un recibo no se edita ni se borra desde el panel
ni desde la app (lo impiden las reglas; sólo el dueño, desde la consola de
Firebase, podría). Un rancho con gente
no se borra, una ubicación con gente tampoco, y **un cliente con facturas o
pagos no se borra: se desactiva**, que guarda todo su historial.

## Operación diaria

1. **Consultar la libreta** — quién está en cada rancho y en cada ubicación, qué
   no come, y si debe. Es la pantalla de todos los días.
2. **Cobrar** — en la tienda, todo el día: Clientes → Cobrar, busca, cobra. O
   directamente desde el renglón de la persona. El recibo le llega en su app.
3. **Emitir lo que cerró** — el aviso en Clientes te lo dice solo. Emite **una
   factura por cliente activo** al precio de su plan, con vista previa antes de
   escribir nada. Lo que ya se pagó no se vuelve a facturar: esa quincena ya
   tiene su factura saldada, o «pagado hasta» ya pasó de ella.
4. **Cerrar la caja** — al final del día, en Cobrar: lo cobrado hoy y todos sus
   recibos. En cada caja de la tienda, **Cerrar turno** imprime su corte; en
   la oficina están todos en **Cajas → Cortes**.

> Buscar a alguien: la lupa en Ranchos busca ranchos *y* personas, y el ícono de
> gente arriba a la derecha abre la lista completa de clientes con un filtro por
> rancho. En la ruta, con más de ocho paradas, aparece su propio buscador.
